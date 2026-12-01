"""Default content shared by the book spotlight, detail page, and editor."""

PASTORS_BOOK_DEFAULTS = {
    'pastors_book_title': 'The Challenge of Acts',
    'pastors_book_author': 'N. T. Wright',
    'pastors_book_description': (
        '<p>A new and inviting introduction to the Acts of the Apostles from New Testament '
        'scholar and theologian N. T. Wright.</p>\n'
        '<p>Acts is a substantial book. It sits right in the middle of the New Testament, '
        'looking back to the four Gospels and ahead to the mission of the early church. '
        'It provides a framework for our understanding of the letters; but it does more than that. '
        'Acts offers a sophisticated and nuanced view of what it means to think of the gospel of Jesus, '
        "Israel's Messiah, going out into the world over which Israel's Messiah claims the status of Lord.</p>"
        '<p>N. T. Wright brings to the book of Acts his expert’s eye on theological nuance and cultural '
        'context, distilling it down into an introductory commentary for anyone looking to take their '
        'reading a little deeper and discover the potential of the church and the Way of Jesus Christ.</p>\n'
    ),
    'pastors_book_image_url': (
        'https://zondervanacademic.nyc3.cdn.digitaloceanspaces.com/production/transforms/'
        'media_zondervan_com/images/product/highres/9780310167990_c25124cf117d5566842eaaf05a27d036.jpg'
    ),
    'pastors_book_cta_text': 'View at Zondervan Academic',
    'pastors_book_cta_link': 'https://zondervanacademic.com/products/the-challenge-of-acts',
}


def current_pastors_book(site_content):
    # Existing databases may still have the previous recommendation saved.
    title = (site_content.get('pastors_book_title') or '').strip()
    if title and title.casefold() != 'life together':
        return site_content
    return {**site_content, **PASTORS_BOOK_DEFAULTS}
