# Allow running from any directory by pointing Python at the project root
import sys, os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
from app import app, db, SiteContent
from datetime import datetime
from pastors_book_content import PASTORS_BOOK_DEFAULTS

def populate_pastors_book():
    with app.app_context():
        data = {
            'pastors_book_active': 'True',
            'pastors_book_label': "Pastor’s Book Pick",
            **PASTORS_BOOK_DEFAULTS,
        }
        
        for key, value in data.items():
            content = SiteContent.query.filter_by(key=key).first()
            if content:
                content.value = value
                content.updated_at = datetime.utcnow()
                print(f"Updated {key}")
            else:
                new_content = SiteContent(key=key, value=value)
                db.session.add(new_content)
                print(f"Created {key}")
        
        db.session.commit()
        print("Successfully populated Pastor's Book Pick data.")

if __name__ == '__main__':
    populate_pastors_book()
