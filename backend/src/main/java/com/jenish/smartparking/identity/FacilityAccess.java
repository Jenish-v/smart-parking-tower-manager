package com.jenish.smartparking.identity;

import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;

final class FacilityAccess {

    private FacilityAccess() { }

    static boolean allows(Authentication authentication, UUID facilityId, String... roles) {
        if (!(authentication instanceof JwtAuthenticationToken token)
                || !(assignments(token).get(facilityId.toString()) instanceof List<?> assignedRoles)) {
            return false;
        }
        return List.of(roles).stream().anyMatch(role -> assignedRoles.contains(role)
                && token.getAuthorities().stream().anyMatch(authority ->
                        authority.getAuthority().equals("ROLE_" + role)));
    }

    static List<UUID> assignedFacilities(Authentication authentication) {
        if (!(authentication instanceof JwtAuthenticationToken token)) {
            return List.of();
        }
        return assignments(token).keySet().stream()
                .map(FacilityAccess::canonicalId)
                .filter(Objects::nonNull)
                .filter(id -> allows(token, id, "OPERATOR", "ADMIN"))
                .toList();
    }

    private static Map<?, ?> assignments(JwtAuthenticationToken token) {
        if (!token.isAuthenticated() || token.getToken().getSubject() == null
                || token.getToken().getSubject().isBlank()) {
            return Map.of();
        }
        return token.getToken().getClaims().get("facility_roles") instanceof Map<?, ?> membership
                ? membership : Map.of();
    }

    private static UUID canonicalId(Object value) {
        if (value instanceof String text) {
            try {
                UUID id = UUID.fromString(text);
                return id.toString().equals(text) ? id : null;
            } catch (IllegalArgumentException ignored) {
                return null;
            }
        }
        return null;
    }
}
