from django.urls import path

from .views import (
    PlateLookupView,
    SyntheticVehicleDetailView,
    SyntheticVehicleExportCSVView,
    SyntheticVehicleListView,
    VehicleDocumentDetailView,
    VehicleDocumentListCreateView,
)

urlpatterns = [
    path("registry/vehicles/", SyntheticVehicleListView.as_view(), name="registry-vehicles"),
    path(
        "registry/vehicles/export/csv/",
        SyntheticVehicleExportCSVView.as_view(),
        name="registry-vehicles-export-csv",
    ),
    path(
        "registry/vehicles/<int:vehicle_id>/",
        SyntheticVehicleDetailView.as_view(),
        name="registry-vehicle-detail",
    ),
    path(
        "registry/vehicles/<int:vehicle_id>/documents/",
        VehicleDocumentListCreateView.as_view(),
        name="registry-vehicle-documents",
    ),
    path(
        "registry/vehicles/<int:vehicle_id>/documents/<int:doc_id>/",
        VehicleDocumentDetailView.as_view(),
        name="registry-vehicle-document-detail",
    ),
    path("registry/lookup/", PlateLookupView.as_view(), name="registry-lookup"),
]
