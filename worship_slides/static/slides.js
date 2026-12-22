(() => {
  const body = document.body;
  const csrf = body.dataset.csrf;
  const isGuest = body.dataset.guest === '1';
  const isPco = body.dataset.pco === '1';
  const isGoogle = body.dataset.google === '1';

  // Wizard state
  let currentStep = 1;
  const wizardSteps = document.querySelectorAll('.wizard-step');
  const wizardPanels = {
    1: document.querySelector('#step-panel-1'),
    2: document.querySelector('#step-panel-2'),
    3: document.querySelector('#step-panel-3'),
    4: document.querySelector('#step-panel-4'),
    5: document.querySelector('#step-panel-5'),
  };

  // Tabs within Step 1
  const tabs = document.querySelectorAll('.source-tab');
  const panels = {
    bulletin: document.querySelector('#tab-bulletin'),
    'planning-center': document.querySelector('#tab-planning-center'),
    combine: document.querySelector('#tab-combine'),
  };

  // Bulletin inputs
  const bulletinUrlInput = document.querySelector('#bulletin-url');
  const fetchBulletinBtn = document.querySelector('#fetch-bulletin-btn');
  const togglePasteBtn = document.querySelector('#toggle-paste-btn');
  const pasteBox = document.querySelector('#paste-box');
  const pasteTextarea = document.querySelector('#bulletin-paste-text');
  const parsePastedBtn = document.querySelector('#parse-pasted-btn');
  const wordFileInput = document.querySelector('#bulletin-file');
  const importWordBtn = document.querySelector('#import-word-btn');

  // Planning Center inputs
  const types = document.querySelector('#service-type');
  const plans = document.querySelector('#service-plan');
  const combineTypes = document.querySelector('#combine-service-type');
  const combinePlans = document.querySelector('#combine-service-plan');
  const combineBtn = document.querySelector('#combine-btn');
  const combineBulletinUrl = document.querySelector('#combine-bulletin-url');

  // Template inputs
  const templateUrlInput = document.querySelector('#template-url');
  const previewTemplateLink = document.querySelector('#preview-template-link');

  // Step 2 Review elements
  const itemList = document.querySelector('#items');
  const notice = document.querySelector('#notice');
  const docTitleInput = document.querySelector('#document-title');
  const itemCountEl = document.querySelector('#item-count');
  const slideCountEl = document.querySelector('#slide-count');
  const addItemBtn = document.querySelector('#add-item-btn');
  const pipeBanner = document.querySelector('#pipe-banner');

  // Step 3 Slide Preview elements
  const slideList = document.querySelector('#slide-list');
  const arrangeList = document.querySelector('#arrange-list');
  const arrangeStatus = document.querySelector('#arrange-status');
  const slideCanvas = document.querySelector('#slide-canvas');
  const slideTitle = document.querySelector('#slide-title');
  const slideContent = document.querySelector('#slide-content');
  const slidePosition = document.querySelector('#slide-position');
  const slideDraftStatus = document.querySelector('#slide-draft-status');
  const deleteSlide = document.querySelector('#delete-slide');
  const deleteSection = document.querySelector('#delete-slide-section');
  const slideFormatting = {
    line_height: document.querySelector('#slide-line-height'),
    side_margin: document.querySelector('#slide-side-margin'),
    vertical_inset: document.querySelector('#slide-vertical-inset'),
  };
  const previewTotalSlidesEl = document.querySelector('#preview-total-slides');

  // Step 4 Publish elements
  const publishSummaryTitle = document.querySelector('#publish-summary-title');
  const publishSummaryDesc = document.querySelector('#publish-summary-desc');
  const publishTemplateLabel = document.querySelector('#publish-template-label');
  const createBtn = document.querySelector('#create-button');
  const publishProgress = document.querySelector('#publish-progress');
  const publishProgressText = document.querySelector('#publish-progress-text');
  const createdLinks = document.querySelector('#created-links');

  let currentItems = [];
  let selectedSlideIndex = 0;
  const draftKey = `cpc-baton-draft:${location.pathname}`;

  function saveDraft() {
    try {
      if (currentItems.length) {
        sessionStorage.setItem(draftKey, JSON.stringify({
          items: currentItems, title: docTitleInput.value, step: currentStep, selectedSlideIndex,
        }));
      } else {
        sessionStorage.removeItem(draftKey);
      }
      slideDraftStatus.textContent = 'Draft saved in this tab.';
    } catch {
      slideDraftStatus.textContent = 'Draft available until you leave or reload this page.';
    }
  }

  docTitleInput.addEventListener('input', saveDraft);

  const showNotice = (message, success = false) => {
    notice.textContent = message;
    notice.className = `notice ${success ? 'success-notice' : ''}`;
    notice.hidden = false;
  };
  const hideNotice = () => { notice.hidden = true; };

  async function postJson(url, payload) {
    const response = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok || data.error) {
      throw new Error(data.error || 'Server returned an error.');
    }
    return data;
  }

  async function postForm(url, formData) {
    const response = await fetch(url, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'X-CSRF-Token': csrf }, body: formData,
    });
    const data = await response.json();
    if (!response.ok || data.error) throw new Error(data.error || 'Server returned an error.');
    return data;
  }

  async function getJson(url) {
    const response = await fetch(url, { credentials: 'same-origin' });
    const data = await response.json();
    if (!response.ok || data.error) throw new Error(data.error || 'Could not load information.');
    return data;
  }

  // Setup CSRF forms for disconnect buttons
  document.querySelectorAll('[data-csrf-form]').forEach((button) => {
    const form = button.closest('form');
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = 'csrf_token';
    input.value = csrf;
    form.append(input);
    form.addEventListener('formdata', (event) => event.formData.append('csrf_token', csrf));
  });

  // Wizard Step Transition
  function goToStep(step) {
    if (step > 1 && !currentItems.length) {
      showNotice('Please import a bulletin or Planning Center plan first.');
      return;
    }
    currentStep = step;
    hideNotice();

    // Update stepper navigation
    wizardSteps.forEach((s) => {
      const sNum = parseInt(s.dataset.step, 10);
      s.classList.remove('active', 'completed');
      if (sNum === step) s.classList.add('active');
      else if (sNum < step) s.classList.add('completed');
    });

    // Update panels
    Object.entries(wizardPanels).forEach(([num, panel]) => {
      if (panel) panel.hidden = parseInt(num, 10) !== step;
    });

    // Specific panel actions
    if (step === 3) {
      renderSlideEditor();
    } else if (step === 4) {
      arrangeStatus.textContent = '';
      renderArrangeSlides();
    } else if (step === 5) {
      updatePublishCard();
    }

    saveDraft();
    window.scrollTo({ top: 120, behavior: 'smooth' });
  }

  // Stepper click handlers
  wizardSteps.forEach((s) => {
    s.addEventListener('click', () => {
      const targetStep = parseInt(s.dataset.step, 10);
      goToStep(targetStep);
    });
  });

  // Navigation button handlers
  document.querySelectorAll('[data-goto-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = parseInt(btn.dataset.gotoStep, 10);
      goToStep(target);
    });
  });

  // Tab switching in Step 1
  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      tabs.forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      const tabKey = tab.dataset.tab;
      Object.entries(panels).forEach(([key, panel]) => {
        if (panel) panel.hidden = key !== tabKey;
      });
      hideNotice();
    });
  });

  // Toggle paste box
  if (togglePasteBtn) {
    togglePasteBtn.addEventListener('click', () => {
      pasteBox.hidden = !pasteBox.hidden;
      if (!pasteBox.hidden) pasteTextarea.focus();
    });
  }

  // Update template preview link when URL changes
  if (templateUrlInput && previewTemplateLink) {
    templateUrlInput.addEventListener('input', () => {
      previewTemplateLink.href = templateUrlInput.value || '#';
    });
  }

  function slidesForItem(item) {
    if (item.slides?.length) return item.slides;

    const blocks = (item.content || '').trim().split(/\n(?:[^\S\n]*\n)+/);
    const slides = [];
    blocks.forEach((block) => {
      const lines = block.split('\n').map((line) => line.trim()).filter(Boolean);
      for (let i = 0; i < lines.length; i += 5) {
        slides.push({ title: item.title, content: lines.slice(i, i + 5).join('\n') });
      }
    });
    return slides.length ? slides : [{ title: item.title, content: '' }];
  }

  function orderedSlideEntries() {
    return currentItems.flatMap((item) =>
      slidesForItem(item).map((slide) => ({ item, slide }))
    ).sort((a, b) => (a.slide.deck_position ?? Number.MAX_SAFE_INTEGER) - (b.slide.deck_position ?? Number.MAX_SAFE_INTEGER));
  }

  function getAllSlideObjects() {
    return orderedSlideEntries().map(({ item, slide }) => ({
      title: slide.title ?? item.title,
      content: slide.content ?? '',
      category: item.category,
      ...slide.formatting,
    }));
  }

  function calculateTotalSlides() {
    return getAllSlideObjects().length;
  }

  function updateSummary() {
    const totalSlides = calculateTotalSlides();
    if (itemCountEl) itemCountEl.textContent = currentItems.length;
    if (slideCountEl) slideCountEl.textContent = totalSlides;
    if (previewTotalSlidesEl) previewTotalSlidesEl.textContent = totalSlides;
  }

  // Step 2: Render Items list in Review Editor
  function renderItems(rows) {
    currentItems = rows.map((row) => ({
      title: row.title || '',
      content: row.content || '',
      category: row.category || 'liturgy',
      slides: row.slides || null,
      pco_synced: !!row.pco_synced,
    }));

    itemList.replaceChildren();

    currentItems.forEach((item, index) => {
      const card = document.createElement('article');
      card.className = 'item-card';

      const number = document.createElement('div');
      number.className = 'item-num';
      number.textContent = String(index + 1).padStart(2, '0');

      const titleCol = document.createElement('label');
      const topRow = document.createElement('div');
      topRow.className = 'item-card-top';

      const catBadge = document.createElement('span');
      catBadge.className = `item-badge item-badge-${item.category || 'liturgy'}`;
      catBadge.textContent = item.category || 'item';

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'item-remove-btn';
      removeBtn.title = 'Remove item';
      removeBtn.textContent = '✕';
      removeBtn.addEventListener('click', () => {
        currentItems.splice(index, 1);
        renderItems(currentItems);
      });

      topRow.append(catBadge, removeBtn);

      const titleInput = document.createElement('input');
      titleInput.value = item.title;
      titleInput.maxLength = 300;
      titleInput.placeholder = 'Item title (e.g. Call to Worship, Hymn)';
      titleInput.addEventListener('input', () => {
        const previousTitle = item.title;
        item.title = titleInput.value;
        item.slides?.forEach((slide) => {
          if (slide.title === previousTitle) slide.title = item.title;
          else if (slide.title?.startsWith(`${previousTitle} · `)) {
            slide.title = item.title + slide.title.slice(previousTitle.length);
          }
        });
        saveDraft();
      });

      titleCol.append(topRow, titleInput);

      const contentCol = document.createElement('label');
      const contentHead = document.createElement('div');
      contentHead.className = 'item-card-top';

      const contentLabel = document.createElement('span');
      contentLabel.textContent = 'SLIDE / LITURGY CONTENT';

      const slideBadge = document.createElement('span');
      slideBadge.className = 'item-slide-badge';
      const sCount = slidesForItem(item).length;
      slideBadge.textContent = `${sCount} ${sCount === 1 ? 'slide' : 'slides'}`;

      contentHead.append(contentLabel, slideBadge);

      const contentTextarea = document.createElement('textarea');
      contentTextarea.value = item.content;
      contentTextarea.rows = 3;
      contentTextarea.maxLength = 10000;
      contentTextarea.placeholder = 'Add or edit lyrics, readings, prayers, and service notes…';
      contentTextarea.addEventListener('input', () => {
        item.content = contentTextarea.value;
        item.slides = null;
        updateSummary();
        saveDraft();
        const freshCount = slidesForItem(item).length;
        slideBadge.textContent = `${freshCount} ${freshCount === 1 ? 'slide' : 'slides'}`;
      });

      contentCol.append(contentHead, contentTextarea);

      card.append(number, titleCol, contentCol);
      itemList.append(card);
    });

    updateSummary();
    saveDraft();
  }

  function renderSlideEditor() {
    // Keep generated slides attached to their service items so edits survive step changes.
    currentItems.forEach((item) => { item.slides = slidesForItem(item); });
    const slides = orderedSlideEntries();
    selectedSlideIndex = Math.min(selectedSlideIndex, slides.length - 1);
    slideList.replaceChildren();

    function applyFormatting(slide) {
      const { line_height, side_margin, vertical_inset } = slide.formatting || {};
      slideContent.style.lineHeight = line_height || '';
      slideCanvas.style.setProperty('--slide-side-margin', side_margin === undefined ? '' : `${side_margin / 11.4 * 100}%`);
      slideContent.style.setProperty('--slide-vertical-inset', vertical_inset === undefined ? '' : `${vertical_inset / 11.4 * 100}cqw`);
    }

    function selectSlide(index) {
      selectedSlideIndex = index;
      const { item, slide } = slides[index];
      Array.from(slideList.children).forEach((button, buttonIndex) => {
        button.setAttribute('aria-current', buttonIndex === index ? 'true' : 'false');
      });
      slideCanvas.dataset.category = item.category;
      slidePosition.textContent = `${index + 1} / ${slides.length}`;
      slideTitle.value = slide.title ?? item.title;
      slideContent.value = slide.content ?? '';
      slideContent.scrollTop = 0;
      deleteSection.setAttribute('aria-label', `Delete section: ${item.title || 'Untitled section'}`);
      if (isGuest) {
        Object.entries(slideFormatting).forEach(([key, select]) => {
          select.value = slide.formatting?.[key] ?? '';
        });
        applyFormatting(slide);
      }
    }

    slides.forEach(({ item, slide }, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = `${index + 1}. ${(slide.title ?? item.title) || 'Untitled slide'}`;
      button.addEventListener('click', () => {
        selectSlide(index);
        saveDraft();
      });
      slideList.append(button);
    });

    function removeSelection(wholeSection) {
      const { item, slide } = slides[selectedSlideIndex];
      const removeItem = wholeSection || item.slides.length === 1;
      if (wholeSection && !window.confirm(`Delete “${item.title || 'Untitled section'}” and all ${item.slides.length} of its slides?`)) return;

      if (removeItem) {
        selectedSlideIndex = slides.findIndex((entry) => entry.item === item);
        currentItems.splice(currentItems.indexOf(item), 1);
      } else {
        item.slides.splice(item.slides.indexOf(slide), 1);
      }

      renderItems(currentItems);
      if (currentItems.length) {
        renderSlideEditor();
        slideList.children[selectedSlideIndex].focus();
        saveDraft();
      } else {
        goToStep(1);
        showNotice('All slides were deleted. Import a bulletin to start a new deck.');
      }
    }

    selectSlide(selectedSlideIndex);
    deleteSlide.onclick = () => removeSelection(false);
    deleteSection.onclick = () => removeSelection(true);
    if (isGuest) {
      Object.entries(slideFormatting).forEach(([key, select]) => {
        select.onchange = () => {
          const { slide } = slides[selectedSlideIndex];
          slide.formatting ??= {};
          if (select.value) slide.formatting[key] = Number(select.value);
          else delete slide.formatting[key];
          applyFormatting(slide);
          saveDraft();
        };
      });
    }
    slideTitle.oninput = () => {
      slides[selectedSlideIndex].slide.title = slideTitle.value;
      slideList.children[selectedSlideIndex].textContent =
        `${selectedSlideIndex + 1}. ${slideTitle.value || 'Untitled slide'}`;
      saveDraft();
    };
    slideContent.oninput = () => {
      slides[selectedSlideIndex].slide.content = slideContent.value;
      saveDraft();
    };
    slideList.children[selectedSlideIndex].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function renderArrangeSlides() {
    currentItems.forEach((item) => { item.slides = slidesForItem(item); });
    const slides = orderedSlideEntries();
    let draggedIndex = null;
    arrangeList.replaceChildren();

    function moveSlide(from, to, direction) {
      if (from === to || to < 0 || to >= slides.length) return;
      const selected = slides[selectedSlideIndex];
      const [moved] = slides.splice(from, 1);
      slides.splice(to, 0, moved);
      slides.forEach(({ slide }, index) => { slide.deck_position = index; });
      selectedSlideIndex = Math.max(0, slides.indexOf(selected));
      saveDraft();
      renderArrangeSlides();

      const title = (moved.slide.title ?? moved.item.title) || 'Untitled slide';
      arrangeStatus.textContent = `${title} moved to position ${to + 1} of ${slides.length}.`;
      const row = arrangeList.children[to];
      const sameDirection = row.querySelector(`[data-move="${direction}"]:not(:disabled)`);
      (sameDirection || row.querySelector('button:not(:disabled)'))?.focus();
    }

    slides.forEach(({ slide, item }, index) => {
      const row = document.createElement('li');
      row.className = 'arrange-row';
      row.draggable = true;
      const grip = document.createElement('span');
      grip.className = 'arrange-grip';
      grip.textContent = '⠿';
      grip.setAttribute('aria-hidden', 'true');

      const copy = document.createElement('div');
      copy.className = 'arrange-copy';
      const title = (slide.title ?? item.title) || 'Untitled slide';
      const heading = document.createElement('strong');
      heading.textContent = `${index + 1}. ${title}`;
      const excerpt = document.createElement('span');
      excerpt.textContent = (slide.content || '').split('\n').find((line) => line.trim()) || '';
      copy.append(heading, excerpt);

      const actions = document.createElement('div');
      actions.className = 'arrange-actions';
      for (const [label, offset] of [['up', -1], ['down', 1]]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'action-button quiet-btn';
        button.dataset.move = label;
        button.textContent = label === 'up' ? '↑' : '↓';
        button.setAttribute('aria-label', `Move slide ${index + 1} ${label}: ${title}`);
        button.disabled = index + offset < 0 || index + offset >= slides.length;
        button.addEventListener('click', () => moveSlide(index, index + offset, label));
        actions.append(button);
      }

      row.addEventListener('dragstart', (event) => {
        draggedIndex = index;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', title);
      });
      row.addEventListener('dragover', (event) => {
        if (draggedIndex === null || draggedIndex === index) return;
        event.preventDefault();
        row.classList.add('drop-target');
      });
      row.addEventListener('dragleave', (event) => {
        if (!row.contains(event.relatedTarget)) row.classList.remove('drop-target');
      });
      row.addEventListener('drop', (event) => {
        event.preventDefault();
        if (draggedIndex !== null) moveSlide(draggedIndex, index, index < draggedIndex ? 'up' : 'down');
      });
      row.addEventListener('dragend', () => {
        draggedIndex = null;
        arrangeList.querySelectorAll('.drop-target').forEach((target) => target.classList.remove('drop-target'));
      });

      row.append(grip, copy, actions);
      arrangeList.append(row);
    });
  }

  // Step 5: Update Publish Card
  function updatePublishCard() {
    const title = docTitleInput.value || 'Sunday Worship Service';
    const total = calculateTotalSlides();
    const tplUrl = (templateUrlInput ? templateUrlInput.value : '').trim();

    if (publishSummaryTitle) publishSummaryTitle.textContent = title;
    if (publishSummaryDesc) {
      publishSummaryDesc.textContent = isGuest ? `${total} slides ready to download.` : `Ready to generate ${total} slides using the standardized CPC template.`;
    }
    if (publishTemplateLabel) {
      const tMatch = tplUrl.match(/\/d\/([a-zA-Z0-9_-]{20,})/) || [null, tplUrl || 'Standardized CPC Template'];
      publishTemplateLabel.textContent = tMatch[1];
    }
  }

  function startDeck(items, title) {
    selectedSlideIndex = 0;
    docTitleInput.value = title;
    if (createdLinks) {
      createdLinks.replaceChildren();
      createdLinks.hidden = true;
    }
    renderItems(items);
    goToStep(2);
  }

  // Add Item button
  if (addItemBtn) {
    addItemBtn.addEventListener('click', () => {
      currentItems.push({
        title: 'New Service Item',
        content: '',
        category: 'liturgy',
        slides: null,
      });
      renderItems(currentItems);
      const allTextareas = itemList.querySelectorAll('textarea');
      if (allTextareas.length) allTextareas[allTextareas.length - 1].focus();
    });
  }

  // Import Bulletin from Google Doc
  if (fetchBulletinBtn) {
    fetchBulletinBtn.addEventListener('click', async () => {
      const docUrl = (bulletinUrlInput.value || '').trim();
      if (!docUrl) {
        showNotice('Please enter a Google Doc URL or ID.');
        return;
      }
      hideNotice();
      fetchBulletinBtn.disabled = true;
      fetchBulletinBtn.querySelector('span:first-child').textContent = 'Fetching Doc…';

      try {
        const data = await postJson('/slides/api/parse-bulletin', { doc_id_or_url: docUrl });
        pipeBanner.hidden = true;
        startDeck(data.items, data.title || 'Sunday Worship Service');
        showNotice(`Imported ${data.items.length} items (${data.slide_count} slides) from bulletin. Review below before creating slides.`, true);
      } catch (err) {
        showNotice(err.message);
      } finally {
        fetchBulletinBtn.disabled = false;
        fetchBulletinBtn.querySelector('span:first-child').textContent = 'Import Bulletin & Continue';
      }
    });
  }

  if (importWordBtn) {
    importWordBtn.addEventListener('click', async () => {
      const file = wordFileInput.files[0];
      if (!file) { showNotice('Choose a .docx bulletin first.'); return; }
      const data = new FormData();
      data.append('bulletin_file', file);
      importWordBtn.disabled = true;
      importWordBtn.querySelector('span').textContent = 'Reading Word bulletin…';
      hideNotice();
      try {
        const result = await postForm('/slides/api/parse-bulletin', data);
        pipeBanner.hidden = true;
        startDeck(result.items, result.title || 'Sunday Worship Service');
        showNotice(`Imported ${result.items.length} items (${result.slide_count} slides) from Word. Review below before creating slides.`, true);
      } catch (err) { showNotice(err.message); }
      finally {
        importWordBtn.disabled = false;
        importWordBtn.querySelector('span').textContent = 'Import Word Bulletin →';
      }
    });
  }

  // Parse pasted bulletin text
  if (parsePastedBtn) {
    parsePastedBtn.addEventListener('click', async () => {
      const text = (pasteTextarea.value || '').trim();
      if (!text) {
        showNotice('Please paste some bulletin text first.');
        return;
      }
      hideNotice();
      parsePastedBtn.disabled = true;
      parsePastedBtn.querySelector('span').textContent = 'Parsing…';

      try {
        const data = await postJson(isGuest ? '/slides/share/parse' : '/slides/api/parse-bulletin', { text });
        pipeBanner.hidden = true;
        startDeck(data.items, 'Sunday Worship Service');
        showNotice(`Parsed ${data.items.length} items (${data.slide_count} slides) from pasted text.`, true);
      } catch (err) {
        showNotice(err.message);
      } finally {
        parsePastedBtn.disabled = false;
        parsePastedBtn.querySelector('span').textContent = 'Parse Pasted Text & Continue →';
      }
    });
  }

  // Load Planning Center Service Types
  if (isPco) {
    getJson('/slides/api/service-types').then((rows) => {
      const optionsHtml = '<option value="">Choose a service type</option>' +
        rows.map((r) => `<option value="${r.id}">${r.name}</option>`).join('');

      if (types) types.innerHTML = optionsHtml;
      if (combineTypes) combineTypes.innerHTML = optionsHtml;

      if (!rows.length) showNotice('No Planning Center service types found for this account.');
    }).catch((err) => showNotice(err.message));
  }

  // PCO Plan selection handler helper
  const setupPlanDropdown = (typeSelect, planSelect, onPlanLoaded) => {
    if (!typeSelect || !planSelect) return;
    typeSelect.addEventListener('change', async () => {
      hideNotice();
      planSelect.disabled = true;
      planSelect.innerHTML = '<option>Loading plans…</option>';
      if (!typeSelect.value) {
        planSelect.innerHTML = '<option value="">Choose a service type first</option>';
        return;
      }
      try {
        const rows = await getJson(`/slides/api/plans/${encodeURIComponent(typeSelect.value)}`);
        planSelect.innerHTML = '<option value="">Choose a service plan</option>';
        rows.forEach((row) => {
          const date = row.date ? ` · ${new Date(`${row.date}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}` : '';
          planSelect.add(new Option(row.title + date, row.id));
        });
        planSelect.disabled = false;
        if (!rows.length) {
          planSelect.innerHTML = '<option value="">No plans found</option>';
          showNotice('No service plans found for this service type.');
        }
      } catch (err) {
        planSelect.innerHTML = '<option value="">Plans unavailable</option>';
        showNotice(err.message);
      }
    });

    if (onPlanLoaded) {
      planSelect.addEventListener('change', onPlanLoaded);
    }
  };

  // PCO-only tab plan load
  setupPlanDropdown(types, plans, async () => {
    hideNotice();
    if (!plans.value) return;
    plans.disabled = true;
    try {
      const rows = await getJson(`/slides/api/plan/${encodeURIComponent(types.value)}/${encodeURIComponent(plans.value)}`);
      pipeBanner.hidden = true;
      const planLabel = plans.options[plans.selectedIndex].text.split(' · ')[0];
      startDeck(rows, `Worship Service · ${planLabel}`);
      showNotice('Planning Center plan loaded. Review items before creating files.', true);
    } catch (err) {
      showNotice(err.message);
    } finally {
      plans.disabled = false;
    }
  });

  // Setup combine plan selector
  setupPlanDropdown(combineTypes, combinePlans, null);

  // Combine Bulletin + Planning Center
  if (combineBtn) {
    combineBtn.addEventListener('click', async () => {
      const docUrl = (combineBulletinUrl ? combineBulletinUrl.value : '').trim();
      const serviceTypeId = combineTypes ? combineTypes.value : '';
      const planId = combinePlans ? combinePlans.value : '';

      if (!docUrl) {
        showNotice('Please enter a Bulletin Google Doc URL or ID.');
        return;
      }
      if (!serviceTypeId || !planId) {
        showNotice('Please select both a Planning Center service type and plan.');
        return;
      }

      hideNotice();
      combineBtn.disabled = true;
      combineBtn.querySelector('span:first-child').textContent = 'Importing & Piping…';

      try {
        // Step 1: Parse the bulletin
        const bulletinData = await postJson('/slides/api/parse-bulletin', { doc_id_or_url: docUrl });
        // Step 2: Pipe PCO song lyrics and items into bulletin
        const pipeData = await postJson('/slides/api/pipe-pco', {
          service_type_id: serviceTypeId,
          plan_id: planId,
          bulletin_items: bulletinData.items,
        });

        pipeBanner.hidden = false;
        pipeBanner.textContent = `Piped lyrics and arrangements from Planning Center into ${pipeData.synced_count || 0} songs.`;
        startDeck(pipeData.items, bulletinData.title || 'Sunday Worship Service');
        showNotice(`Combined bulletin & Planning Center: ${pipeData.items.length} items (${pipeData.slide_count} slides) ready.`, true);
      } catch (err) {
        showNotice(err.message);
      } finally {
        combineBtn.disabled = false;
        combineBtn.querySelector('span:first-child').textContent = 'Import & Pipe Planning Center Lyrics →';
      }
    });
  }

  async function buildGuestDeck(title) {
    const response = await fetch('/slides/share/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify({ title, slides: getAllSlideObjects() }),
    });
    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error);
    }
    return response.blob();
  }

  const downloadButton = document.querySelector('#download-button');
  if (downloadButton) {
    downloadButton.addEventListener('click', async () => {
      downloadButton.disabled = true;
      hideNotice();
      const title = docTitleInput.value.trim() || 'Sunday Worship Service';
      try {
        const url = URL.createObjectURL(await buildGuestDeck(title));
        const link = document.createElement('a');
        link.href = url;
        link.download = `${title}.pptx`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      } catch (error) {
        showNotice(error.message || 'Could not download the slide deck.');
      } finally {
        downloadButton.disabled = false;
      }
    });
  }

  if (createBtn) {
    createBtn.addEventListener('click', async (event) => {
      const button = event.currentTarget;
      const outputs = [];
      if (document.querySelector('#make-slides').checked) outputs.push('slides');
      if (document.querySelector('#make-doc').checked) outputs.push('doc');

      if (!outputs.length) {
        showNotice('Choose Google Slides, Google Doc, or both.');
        return;
      }

      const templateId = (templateUrlInput ? templateUrlInput.value : '').trim();
      button.disabled = true;
      publishProgress.hidden = false;
      publishProgressText.textContent = 'Cloning standardized template and populating slides in Google Drive…';
      hideNotice();

      try {
        const responseData = await postJson('/slides/api/create', {
          title: docTitleInput.value || 'Sunday Worship Service',
          items: currentItems.map((item) => ({ ...item, slides: slidesForItem(item) })),
          outputs,
          template_id: templateId,
          output_folder_id: document.querySelector('#output-folder-url').value.trim(),
        });

        publishProgress.hidden = true;
        createdLinks.replaceChildren();
        createdLinks.hidden = false;

        const linkConfigs = [
          ['slides', 'Edit in Google Slides'],
          ['doc', 'Open Google Doc'],
        ];

        linkConfigs.forEach(([key, label]) => {
          if (responseData.created && responseData.created[key]) {
            const itemObj = responseData.created[key];
            const link = document.createElement('a');
            link.href = itemObj.url;
            link.target = '_blank';
            link.rel = 'noopener';
            link.textContent = `${label} ↗`;
            createdLinks.append(link);
          }
        });

        showNotice('Your files are ready in Google Drive.', true);
      } catch (err) {
        publishProgress.hidden = true;
        showNotice(err.message);
      } finally {
        button.disabled = false;
      }
    });
  }

  let draft;
  try {
    draft = JSON.parse(sessionStorage.getItem(draftKey));
  } catch {
    // The editor remains usable when browser storage is unavailable.
  }
  if (draft?.items?.length) {
    selectedSlideIndex = draft.selectedSlideIndex || 0;
    docTitleInput.value = draft.title || '';
    renderItems(draft.items);
    goToStep(Math.min(Math.max(draft.step || 3, 1), 4));
  }
})();
