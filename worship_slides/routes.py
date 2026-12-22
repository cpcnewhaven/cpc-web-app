"""Staff and guest routes for the worship slides workspace."""

import hmac
import json
import logging
import os
import re
import time
import uuid
from functools import wraps
from io import BytesIO

from flask import abort, current_app, jsonify, redirect, render_template, request, send_file, session, url_for

from . import worship_slides_bp
from .bulletin_parser import (
    DEFAULT_BULLETIN_DOC_ID,
    DEFAULT_SLIDES_TEMPLATE_ID,
    extract_google_id,
    extract_text_from_docx,
    merge_pco_with_bulletin,
    parse_bulletin_text,
)
from .integrations import (
    IntegrationError,
    create_google_doc,
    create_google_presentation,
    exchange_google_code,
    get_google_doc,
    get_plan_items,
    google_access_token,
    google_authorize_url,
    google_configured,
    list_plans,
    list_service_types,
)

logger = logging.getLogger(__name__)

PCO_TOKEN_KEY = "worship_slides_pco_tokens"
GOOGLE_TOKEN_KEY = "worship_slides_google_tokens"
TEMPLATE_ID_KEY = "worship_slides_template_id"
LAST_BULLETIN_KEY = "worship_slides_last_bulletin_id"
OUTPUT_FOLDER_KEY = "worship_slides_output_folder_id"


def staff_only(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if not session.get("authenticated"):
            return redirect(url_for("admin_login", next=request.path))
        return view(*args, **kwargs)
    return wrapped


def _get_token(key):
    from app import SiteContent
    row = SiteContent.query.filter_by(key=key).first()
    return json.loads(row.value) if row and row.value else None


def _save_token(key, token):
    from app import SiteContent, db
    row = SiteContent.query.filter_by(key=key).first()
    if row:
        row.value = json.dumps(token)
    else:
        db.session.add(SiteContent(key=key, value=json.dumps(token)))
    db.session.commit()


def _delete_token(key):
    from app import SiteContent, db
    SiteContent.query.filter_by(key=key).delete()
    db.session.commit()


def _get_setting(key, default=""):
    from app import SiteContent
    row = SiteContent.query.filter_by(key=key).first()
    return row.value if row and row.value else default


def _save_setting(key, value):
    from app import SiteContent, db
    row = SiteContent.query.filter_by(key=key).first()
    if row:
        row.value = str(value)
    else:
        db.session.add(SiteContent(key=key, value=str(value)))
    db.session.commit()


def _csrf_ok():
    supplied = request.headers.get("X-CSRF-Token") or request.form.get("csrf_token", "")
    return bool(session.get("slides_csrf")) and hmac.compare_digest(supplied, session["slides_csrf"])


def _pco_access_token():
    token = _get_token(PCO_TOKEN_KEY)
    if not token:
        raise IntegrationError("Connect Planning Center Services to browse worship plans.")
    expires_at = token.get("expires_at", 0)
    if expires_at and expires_at <= time.time() + 60:
        refresh = token.get("refresh_token")
        if not refresh:
            raise IntegrationError("Planning Center connection expired. Reconnect Planning Center Services.")
        import requests
        response = requests.post("https://api.planningcenteronline.com/oauth/token", data={
            "grant_type": "refresh_token",
            "refresh_token": refresh,
            "client_id": os.getenv("PLANNING_CENTER_CLIENT_ID", ""),
            "client_secret": os.getenv("PLANNING_CENTER_CLIENT_SECRET", ""),
        }, timeout=20)
        if not response.ok:
            raise IntegrationError("Planning Center connection expired. Reconnect Planning Center Services.")
        updated = response.json()
        updated.setdefault("refresh_token", refresh)
        updated["expires_at"] = time.time() + updated.get("expires_in", 3600)
        token.update(updated)
        _save_token(PCO_TOKEN_KEY, token)
    return token["access_token"]


@worship_slides_bp.route("/")
@staff_only
def workspace():
    if "slides_csrf" not in session:
        session["slides_csrf"] = uuid.uuid4().hex

    template_id = _get_setting(TEMPLATE_ID_KEY, DEFAULT_SLIDES_TEMPLATE_ID)
    bulletin_id = _get_setting(LAST_BULLETIN_KEY, DEFAULT_BULLETIN_DOC_ID)

    default_template_url = f"https://docs.google.com/presentation/d/{template_id}/edit"
    default_bulletin_url = f"https://docs.google.com/document/d/{bulletin_id}/edit"

    return render_template(
        "slides_workspace.html",
        csrf_token=session["slides_csrf"],
        pco_connected=bool(_get_token(PCO_TOKEN_KEY)),
        google_connected=bool(_get_token(GOOGLE_TOKEN_KEY)),
        google_configured=google_configured(),
        default_template_url=default_template_url,
        default_bulletin_url=default_bulletin_url,
        template_id=template_id,
        bulletin_id=bulletin_id,
        output_folder_id=_get_setting(OUTPUT_FOLDER_KEY, ""),
    )


@worship_slides_bp.route("/share/")
def guest_workspace():
    if "slides_csrf" not in session:
        session["slides_csrf"] = uuid.uuid4().hex
    return render_template("slides_workspace.html", guest=True, csrf_token=session["slides_csrf"])


def _guest_payload():
    if not _csrf_ok():
        return None, (jsonify(error="Reload the workspace and try again."), 400)
    limit = 512 * 1024
    data = request.stream.read(limit + 1)
    if len(data) > limit:
        return None, (jsonify(error="This bulletin or deck is too large."), 413)
    try:
        payload = json.loads(data)
    except (ValueError, UnicodeError):
        payload = None
    if not isinstance(payload, dict):
        return None, (jsonify(error="The request could not be read."), 400)
    return payload, None


@worship_slides_bp.route("/share/parse", methods=["POST"])
def guest_parse():
    payload, error = _guest_payload()
    if error:
        return error
    text = payload.get("text")
    if not isinstance(text, str) or not text.strip():
        return jsonify(error="Paste the order of worship to continue."), 400
    if len(text) > 50000:
        return jsonify(error="Keep the bulletin under 50,000 characters."), 413
    items = parse_bulletin_text(text)
    if not items:
        return jsonify(error="No order of worship items were found."), 400
    return jsonify(items=items, slide_count=sum(len(item["slides"]) for item in items))


@worship_slides_bp.route("/share/download", methods=["POST"])
def guest_download():
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE, PP_ALIGN
    from pptx.util import Inches, Pt

    payload, error = _guest_payload()
    if error:
        return error
    title = payload.get("title")
    slides = payload.get("slides")
    if not isinstance(title, str) or not isinstance(slides, list) or not 1 <= len(slides) <= 250:
        return jsonify(error="Add a title and between 1 and 250 slides."), 400
    formatting_options = {
        "line_height": (1, 1.25, 1.5, 2),
        "side_margin": (0.3, 0.6, 0.9, 1.2),
        "vertical_inset": (0.25, 0.5, 0.75),
    }
    for slide in slides:
        if not isinstance(slide, dict) or any(
            not isinstance(slide.get(field), str) or len(slide[field]) > limit
            for field, limit in (("title", 300), ("content", 10000))
        ):
            return jsonify(error="Shorten the slide titles or text and try again."), 400
        for field, options in formatting_options.items():
            if field in slide and (type(slide[field]) not in (int, float) or slide[field] not in options):
                return jsonify(error="Choose one of Baton’s slide spacing or margin options."), 400

    # Strip characters disallowed by XML before passing user text to PowerPoint.
    def xml_text(value):
        return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]", "", value)

    deck = Presentation()
    deck.slide_width = Inches(11.4)
    deck.slide_height = Inches(7.5)
    deck.core_properties.title = xml_text(title[:160])
    for entry in slides:
        slide = deck.slides.add_slide(deck.slide_layouts[6])
        slide.background.fill.solid()
        slide.background.fill.fore_color.rgb = RGBColor.from_string("000000")
        is_song = entry.get("category") == "song"
        for top, height in ((0, 0.33 if is_song else 1.5), (7.17, 0.33)):
            band = slide.shapes.add_shape(
                MSO_SHAPE.RECTANGLE, 0, Inches(top), deck.slide_width, Inches(height),
            )
            band.line.fill.background()
            band.fill.gradient()
            band.fill.gradient_angle = 0
            band.fill.gradient_stops[0].color.rgb = RGBColor.from_string("F17F31")
            band.fill.gradient_stops[1].color.rgb = RGBColor.from_string("B52905")
        for field, top, height, size, color in (
            ("title", 0.37 if is_song else 0.28, 0.76 if is_song else 0.94,
             30 if is_song else 38, "B7B7B7" if is_song else "FFFFFF"),
            ("content", 1.4 if is_song else 1.8, 5.4 if is_song else 5.1,
             46 if is_song else 38, "FFFFFF"),
        ):
            margin = entry.get("side_margin", 0.3)
            inset = entry.get("vertical_inset", 0) if field == "content" else 0
            left = Inches(margin)
            box = slide.shapes.add_textbox(
                left, Inches(top + inset), deck.slide_width - 2 * left, Inches(height - 2 * inset),
            )
            if field == "title" and not is_song:
                box.line.color.rgb = RGBColor.from_string("FFFFFF")
                box.line.width = Pt(1.5)
            frame = box.text_frame
            value = xml_text(entry[field])
            frame.text = value.upper() if field == "title" else value
            frame.word_wrap = True
            frame.auto_size = MSO_AUTO_SIZE.TEXT_TO_FIT_SHAPE
            frame.vertical_anchor = MSO_ANCHOR.TOP if field == "content" and not is_song else MSO_ANCHOR.MIDDLE
            for paragraph in frame.paragraphs:
                paragraph.alignment = PP_ALIGN.CENTER if is_song else PP_ALIGN.LEFT
                if field == "content" and "line_height" in entry:
                    paragraph.line_spacing = float(entry["line_height"])
                paragraph.font.name = "Hind Guntur"
                paragraph.font.size = Pt(size)
                paragraph.font.bold = (field == "title" and not is_song) or (
                    field == "content" and (is_song or paragraph.text.lstrip().startswith(("People:", "All:")))
                )
                paragraph.font.color.rgb = RGBColor.from_string(color)

    output = BytesIO()
    deck.save(output)
    output.seek(0)
    return send_file(output, as_attachment=True, download_name="worship-slides.pptx")


@worship_slides_bp.route("/connect/planning-center")
@staff_only
def connect_planning_center():
    if not os.getenv("PLANNING_CENTER_CLIENT_ID") or not os.getenv("PLANNING_CENTER_CLIENT_SECRET"):
        return redirect(url_for("worship_slides.workspace", setup="planning-center"))
    state = uuid.uuid4().hex
    session["slides_pco_oauth_state"] = state
    from urllib.parse import urlencode
    query = urlencode({
        "client_id": os.environ["PLANNING_CENTER_CLIENT_ID"],
        "redirect_uri": url_for("worship_slides.planning_center_callback", _external=True),
        "response_type": "code",
        "scope": "services",
        "state": state,
    })
    return redirect("https://api.planningcenteronline.com/oauth/authorize?" + query)


@worship_slides_bp.route("/connect/planning-center/callback")
@staff_only
def planning_center_callback():
    expected = session.pop("slides_pco_oauth_state", "")
    if request.args.get("error"):
        return redirect(url_for("worship_slides.workspace", setup="planning-center"))
    if not request.args.get("code") or not hmac.compare_digest(request.args.get("state", ""), expected):
        abort(400)
    import requests
    response = requests.post("https://api.planningcenteronline.com/oauth/token", data={
        "grant_type": "authorization_code",
        "code": request.args["code"],
        "redirect_uri": url_for("worship_slides.planning_center_callback", _external=True),
        "client_id": os.getenv("PLANNING_CENTER_CLIENT_ID", ""),
        "client_secret": os.getenv("PLANNING_CENTER_CLIENT_SECRET", ""),
    }, timeout=20)
    if not response.ok:
        current_app.logger.warning("Planning Center worship OAuth failed: %s", response.status_code)
        return redirect(url_for("worship_slides.workspace", setup="planning-center"))
    token = response.json()
    token["expires_at"] = time.time() + token.get("expires_in", 3600)
    _save_token(PCO_TOKEN_KEY, token)
    return redirect(url_for("worship_slides.workspace", connected="planning-center"))


@worship_slides_bp.route("/connect/google")
@staff_only
def connect_google():
    try:
        state = uuid.uuid4().hex
        session["slides_google_oauth_state"] = state
        target = google_authorize_url(state, url_for("worship_slides.google_callback", _external=True))
        return redirect(target)
    except IntegrationError:
        return redirect(url_for("worship_slides.workspace", setup="google"))


@worship_slides_bp.route("/connect/google/callback")
@staff_only
def google_callback():
    expected = session.pop("slides_google_oauth_state", "")
    if request.args.get("error"):
        return redirect(url_for("worship_slides.workspace", setup="google"))
    if not request.args.get("code") or not hmac.compare_digest(request.args.get("state", ""), expected):
        abort(400)
    try:
        token = exchange_google_code(request.args["code"], url_for("worship_slides.google_callback", _external=True))
        token["expires_at"] = time.time() + token.get("expires_in", 3600)
        old_token = _get_token(GOOGLE_TOKEN_KEY)
        if old_token and not token.get("refresh_token"):
            token["refresh_token"] = old_token.get("refresh_token")
        _save_token(GOOGLE_TOKEN_KEY, token)
    except IntegrationError:
        return redirect(url_for("worship_slides.workspace", setup="google"))
    return redirect(url_for("worship_slides.workspace", connected="google"))


@worship_slides_bp.route("/disconnect/<provider>", methods=["POST"])
@staff_only
def disconnect(provider):
    if not _csrf_ok():
        abort(400)
    key = {"planning-center": PCO_TOKEN_KEY, "google": GOOGLE_TOKEN_KEY}.get(provider)
    if not key:
        abort(404)
    _delete_token(key)
    return redirect(url_for("worship_slides.workspace"))


@worship_slides_bp.route("/api/service-types")
@staff_only
def api_service_types():
    try:
        entries = list_service_types(_pco_access_token())
        return jsonify([{"id": row["id"], "name": row.get("attributes", {}).get("name", "Service type")} for row in entries])
    except IntegrationError as exc:
        return jsonify({"error": str(exc)}), 400


@worship_slides_bp.route("/api/plans/<service_type_id>")
@staff_only
def api_plans(service_type_id):
    try:
        plans = list_plans(_pco_access_token(), service_type_id)
        return jsonify([{
            "id": plan["id"],
            "title": plan.get("attributes", {}).get("title") or "Untitled plan",
            "date": plan.get("attributes", {}).get("sort_date"),
        } for plan in plans])
    except IntegrationError as exc:
        return jsonify({"error": str(exc)}), 400


@worship_slides_bp.route("/api/plan/<service_type_id>/<plan_id>")
@staff_only
def api_plan(service_type_id, plan_id):
    try:
        return jsonify(get_plan_items(_pco_access_token(), service_type_id, plan_id))
    except IntegrationError as exc:
        return jsonify({"error": str(exc)}), 400


@worship_slides_bp.route("/api/parse-bulletin", methods=["POST"])
@staff_only
def api_parse_bulletin():
    if not _csrf_ok():
        abort(400)
    upload = request.files.get("bulletin_file")
    if upload:
        if not upload.filename.lower().endswith(".docx"):
            return jsonify({"error": "Upload a Microsoft Word .docx bulletin. For older .doc files, save a copy as .docx first."}), 400
        word_data = upload.stream.read(10 * 1024 * 1024 + 1)
        if len(word_data) > 10 * 1024 * 1024:
            return jsonify({"error": "Bulletin file is too large. Keep it under 10 MB."}), 413
        try:
            raw_text = extract_text_from_docx(word_data)
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400
        items = parse_bulletin_text(raw_text)
        return jsonify({
            "title": upload.filename.rsplit(".", 1)[0] or "Worship Service",
            "items": items,
            "slide_count": sum(len(it.get("slides", [])) for it in items),
            "source": "word_docx",
        })

    payload = request.get_json(silent=True) or {}
    doc_id_or_url = (payload.get("doc_id_or_url") or "").strip()
    raw_text = (payload.get("text") or "").strip()

    if not doc_id_or_url and not raw_text:
        return jsonify({"error": "Provide a Google Doc link or paste bulletin text."}), 400

    # If raw text was supplied directly, parse it without requiring Google OAuth
    if raw_text and not doc_id_or_url:
        items = parse_bulletin_text(raw_text)
        return jsonify({
            "title": "Worship Service",
            "items": items,
            "slide_count": sum(len(it.get("slides", [])) for it in items),
            "source": "text",
        })

    # Fetch from Google Docs API
    token = _get_token(GOOGLE_TOKEN_KEY)
    if not token:
        if raw_text:
            items = parse_bulletin_text(raw_text)
            return jsonify({
                "title": "Worship Service",
                "items": items,
                "slide_count": sum(len(it.get("slides", [])) for it in items),
                "source": "text",
                "notice": "Google Drive is not connected yet, so pasted text was used.",
            })
        return jsonify({
            "error": "Connect Google Drive to fetch documents directly, or paste bulletin text below."
        }), 400

    try:
        token = google_access_token(token)
        doc_result = get_google_doc(token, doc_id_or_url)
        _save_token(GOOGLE_TOKEN_KEY, token)

        clean_id = extract_google_id(doc_id_or_url)
        if clean_id:
            _save_setting(LAST_BULLETIN_KEY, clean_id)

        items = doc_result["items"]
        return jsonify({
            "title": doc_result["title"],
            "doc_id": doc_result["id"],
            "url": doc_result["url"],
            "text": doc_result["text"],
            "items": items,
            "slide_count": sum(len(it.get("slides", [])) for it in items),
            "source": "google_doc",
        })
    except IntegrationError as exc:
        _save_token(GOOGLE_TOKEN_KEY, token)
        # If fetch fails but raw text was also provided, fall back gracefully
        if raw_text:
            items = parse_bulletin_text(raw_text)
            return jsonify({
                "title": "Worship Service",
                "items": items,
                "slide_count": sum(len(it.get("slides", [])) for it in items),
                "source": "text",
                "notice": f"Could not fetch from Google Doc ({exc}). Pasted text was parsed instead.",
            })
        return jsonify({"error": str(exc)}), 502


@worship_slides_bp.route("/api/pipe-pco", methods=["POST"])
@staff_only
def api_pipe_pco():
    """Pipe Planning Center plan items (e.g. lyrics from arrangements) into bulletin items."""
    if not _csrf_ok():
        abort(400)
    payload = request.get_json(silent=True) or {}
    service_type_id = payload.get("service_type_id")
    plan_id = payload.get("plan_id")
    bulletin_items = payload.get("bulletin_items")

    if not service_type_id or not plan_id:
        return jsonify({"error": "Select a Planning Center service type and plan to pipe."}), 400
    if not isinstance(bulletin_items, list):
        return jsonify({"error": "No bulletin items provided to pipe into."}), 400

    try:
        pco_items = get_plan_items(_pco_access_token(), service_type_id, plan_id)
        merged = merge_pco_with_bulletin(bulletin_items, pco_items)
        synced_count = sum(1 for it in merged if it.get("pco_synced"))
        return jsonify({
            "items": merged,
            "slide_count": sum(len(it.get("slides", [])) for it in merged),
            "synced_count": synced_count,
        })
    except IntegrationError as exc:
        return jsonify({"error": str(exc)}), 400


@worship_slides_bp.route("/api/create", methods=["POST"])
@staff_only
def api_create():
    if not _csrf_ok():
        abort(400)
    payload = request.get_json(silent=True) or {}
    title = (payload.get("title") or "").strip()[:160]
    items = payload.get("items")
    outputs = payload.get("outputs")
    template_id = (payload.get("template_id") or "").strip() or DEFAULT_SLIDES_TEMPLATE_ID
    output_folder_id = extract_google_id((payload.get("output_folder_id") or "").strip())

    if not title or not isinstance(items, list) or not items or len(items) > 100:
        return jsonify({"error": "Add a title and at least one service item."}), 400

    safe_items = []
    for item in items:
        if not isinstance(item, dict):
            continue
        safe_items.append({
            "title": str(item.get("title", ""))[:300],
            "content": str(item.get("content", ""))[:10000],
            "slides": item.get("slides") if isinstance(item.get("slides"), list) else None,
            "category": str(item.get("category", "liturgy")),
        })

    if not safe_items:
        return jsonify({"error": "There are no usable service items to publish."}), 400
    if not isinstance(outputs, list) or not outputs or any(x not in ("slides", "doc") for x in outputs):
        return jsonify({"error": "Choose Google Slides, Google Docs, or both."}), 400

    token = _get_token(GOOGLE_TOKEN_KEY)
    if not token:
        return jsonify({"error": "Connect Google Drive before creating files."}), 400

    created = {}
    clean_template_id = extract_google_id(template_id)
    if clean_template_id:
        _save_setting(TEMPLATE_ID_KEY, clean_template_id)
    _save_setting(OUTPUT_FOLDER_KEY, output_folder_id)

    try:
        token = google_access_token(token)
        for output in outputs:
            created[output] = (
                create_google_presentation(token, title, safe_items, template_id=clean_template_id, folder_id=output_folder_id)
                if output == "slides" else create_google_doc(token, title, safe_items)
            )
        _save_token(GOOGLE_TOKEN_KEY, token)
    except IntegrationError as exc:
        _save_token(GOOGLE_TOKEN_KEY, token)
        return jsonify({"error": str(exc), "created": created}), 502

    return jsonify({"created": created})
