from django.urls import path

from .calibration import (
    CameraCalibrationImageView,
    CameraCalibrationView,
    InternalCalibrationClaimView,
    InternalCalibrationResultView,
)
from .views import (
    BasemapPMTilesView,
    CameraDetailView,
    CameraListCreateView,
    CameraLiveFrameView,
    GeoLocateView,
    InfractionTypeDetailView,
    InfractionTypeListView,
    InternalCameraStatusView,
    InternalLiveCamerasView,
    RegionGeoListView,
    RegionHierarchyView,
    SiteDetailView,
    SiteListCreateView,
    ZoneListView,
)

urlpatterns = [
    path("zones/", ZoneListView.as_view(), name="zones-list"),
    path("cameras/", CameraListCreateView.as_view(), name="cameras-list"),
    path("cameras/<int:camera_id>/", CameraDetailView.as_view(), name="camera-detail"),
    path("cameras/<int:camera_id>/live-frame/", CameraLiveFrameView.as_view(), name="camera-live-frame"),
    path("cameras/<int:camera_id>/calibration/", CameraCalibrationView.as_view(), name="camera-calibration"),
    path(
        "cameras/<int:camera_id>/calibration-image/",
        CameraCalibrationImageView.as_view(),
        name="camera-calibration-image",
    ),
    path("geo/basemap.pmtiles", BasemapPMTilesView.as_view(), name="geo-basemap-pmtiles"),
    path("geo/regions/", RegionGeoListView.as_view(), name="geo-regions"),
    path("geo/regions/<str:pcode>/hierarchy/", RegionHierarchyView.as_view(), name="geo-region-hierarchy"),
    path("geo/locate/", GeoLocateView.as_view(), name="geo-locate"),
    path("sites/", SiteListCreateView.as_view(), name="sites-list"),
    path("sites/<int:site_id>/", SiteDetailView.as_view(), name="site-detail"),
    path("infraction-types/", InfractionTypeListView.as_view(), name="infraction-types-list"),
    path("infraction-types/<int:type_id>/", InfractionTypeDetailView.as_view(), name="infraction-type-detail"),
    # Internal worker endpoints
    path("internal/cameras/live/", InternalLiveCamerasView.as_view(), name="internal-cameras-live"),
    path(
        "internal/cameras/<int:camera_id>/status/",
        InternalCameraStatusView.as_view(),
        name="internal-camera-status",
    ),
    path(
        "internal/calibrations/claim/", InternalCalibrationClaimView.as_view(), name="internal-calibration-claim"
    ),
    path(
        "internal/calibrations/<uuid:calibration_id>/",
        InternalCalibrationResultView.as_view(),
        name="internal-calibration-result",
    ),
]
