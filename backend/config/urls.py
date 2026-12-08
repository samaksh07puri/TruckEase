"""Root URL configuration for StormRoute."""

from pathlib import Path

from django.conf import settings
from django.http import FileResponse, JsonResponse
from django.urls import include, path, re_path

FRONTEND_INDEX = Path(settings.BASE_DIR) / "frontend_dist" / "index.html"


def spa(request, path=""):
    """Serve the built React app, with a helpful message when it is absent."""
    if not FRONTEND_INDEX.exists():
        return JsonResponse(
            {
                "detail": "Frontend build not found. Run the Vite dev server or "
                "`npm run build` and copy the dist folder to backend/frontend_dist."
            },
            status=503,
        )
    return FileResponse(open(FRONTEND_INDEX, "rb"), content_type="text/html")


urlpatterns = [
    path("api/", include("trips.urls")),
    re_path(r"^(?!api/|static/).*$", spa),
]
