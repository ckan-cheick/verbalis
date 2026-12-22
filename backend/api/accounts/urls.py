from django.urls import path

from .views import (
    LoginView,
    LogoutView,
    MeView,
    PermissionListView,
    RefreshView,
    RoleDetailView,
    RoleListCreateView,
    SecurityStatusView,
    SessionListView,
    SessionRevokeView,
    UserDetailView,
    UserListCreateView,
    UserReset2FAView,
    UserResetPasswordView,
    UserUnlockView,
    Verify2FAView,
)

urlpatterns = [
    path("login/", LoginView.as_view(), name="auth-login"),
    path("verify-2fa/", Verify2FAView.as_view(), name="auth-verify-2fa"),
    path("refresh/", RefreshView.as_view(), name="auth-refresh"),
    path("logout/", LogoutView.as_view(), name="auth-logout"),
    path("me/", MeView.as_view(), name="auth-me"),
    path("permissions/", PermissionListView.as_view(), name="auth-permissions"),
    path("roles/", RoleListCreateView.as_view(), name="auth-roles"),
    path("roles/<int:role_id>/", RoleDetailView.as_view(), name="auth-role-detail"),
    path("users/", UserListCreateView.as_view(), name="auth-users"),
    path("users/<int:user_id>/", UserDetailView.as_view(), name="auth-user-detail"),
    path(
        "users/<int:user_id>/reset-password/",
        UserResetPasswordView.as_view(),
        name="auth-user-reset-password",
    ),
    path("users/<int:user_id>/reset-2fa/", UserReset2FAView.as_view(), name="auth-user-reset-2fa"),
    path("users/<int:user_id>/unlock/", UserUnlockView.as_view(), name="auth-user-unlock"),
    path("sessions/", SessionListView.as_view(), name="auth-sessions"),
    path("sessions/<uuid:session_id>/revoke/", SessionRevokeView.as_view(), name="auth-session-revoke"),
    path("security-status/", SecurityStatusView.as_view(), name="auth-security-status"),
]
