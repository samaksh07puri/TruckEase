import os
import sys
from pathlib import Path

# Make the Django project importable when the WSGI module is loaded directly
# by a platform that does not add the manage.py directory to sys.path.
BASE_DIR = Path(__file__).resolve().parent.parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from django.core.wsgi import get_wsgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
application = get_wsgi_application()
