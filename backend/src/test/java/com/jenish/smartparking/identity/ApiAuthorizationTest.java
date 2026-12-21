package com.jenish.smartparking.identity;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jenish.smartparking.audit.application.AuditHistory;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = {
        "smart-parking.security.enabled=true",
        "smart-parking.security.issuer-uri=https://identity.example.test",
        "management.endpoints.web.exposure.include=health,info,prometheus",
        "spring.flyway.enabled=false",
        "spring.autoconfigure.exclude=org.springframework.boot.jdbc.autoconfigure.DataSourceAutoConfiguration"
})
@AutoConfigureMockMvc
class ApiAuthorizationTest {

    private static final String FACILITY_ID = "d936bb7d-3027-47aa-a47b-d04a37e07310";

    private static final String SECOND_FACILITY = "ea7a411a-e748-49e6-92de-e86b050da367";

    private static final String RECORD_ID = "ed11775b-11bd-4dc1-92f5-0db1cb1258da";

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private AuditHistory auditHistory;

    @Test
    void leavesHealthAndContractEndpointsPublic() throws Exception {
        mockMvc.perform(get("/actuator/health"))
                .andExpect(status().isOk());
        mockMvc.perform(get("/openapi.yaml"))
                .andExpect(status().isOk());
    }

    @Test
    void separatesPlatformMetricsFromFacilityRoles() throws Exception {
        mockMvc.perform(get("/actuator/prometheus")
                        .with(jwt().authorities(new SimpleGrantedAuthority("ROLE_OPERATOR"))))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
        mockMvc.perform(get("/actuator/prometheus").with(facilityUser("admin-a", FACILITY_ID, "ADMIN")))
                .andExpect(status().isForbidden());
        mockMvc.perform(get("/actuator/prometheus")
                        .with(jwt().authorities(new SimpleGrantedAuthority("ROLE_MONITOR"))))
                .andExpect(status().isOk());
    }

    @Test
    void returnsAStableProblemWhenAuthenticationIsMissing() throws Exception {
        mockMvc.perform(get("/api/v1/unmapped"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"))
                .andExpect(jsonPath("$.status").value(401));
    }

    @Test
    void permitsOperatorsToUseParkingCommands() throws Exception {
        mockMvc.perform(post("/api/v1/facilities/" + FACILITY_ID + "/parking-sessions/entries")
                        .with(facilityUser("operator-a", FACILITY_ID, "OPERATOR"))
                        .header("Idempotency-Key", UUID.randomUUID())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void reservesFeeAdjustmentsForAdministrators() throws Exception {
        String path = "/api/v1/facilities/" + FACILITY_ID
                + "/parking-sessions/" + UUID.randomUUID()
                + "/receipt/adjustments/" + UUID.randomUUID();
        mockMvc.perform(put(path)
                        .with(facilityUser("operator-a", FACILITY_ID, "OPERATOR"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
        mockMvc.perform(put(path)
                        .with(facilityUser("admin-a", FACILITY_ID, "ADMIN"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void mapsOidcRolesToSpringAuthorities() {
        Jwt token = Jwt.withTokenValue("token")
                .header("alg", "none")
                .subject("operator-1")
                .claim("roles", List.of("OPERATOR", "ADMIN"))
                .build();

        var authentication = SecurityConfiguration.jwtAuthenticationConverter().convert(token);

        org.junit.jupiter.api.Assertions.assertTrue(authentication.getAuthorities().contains(
                new SimpleGrantedAuthority("ROLE_OPERATOR")));
        org.junit.jupiter.api.Assertions.assertTrue(authentication.getAuthorities().contains(
                new SimpleGrantedAuthority("ROLE_ADMIN")));
    }

    @Test
    void reservesAuditHistoryForAdministrators() throws Exception {
        when(auditHistory.find(any(), any(), eq(100))).thenReturn(List.of());
        String path = "/api/v1/facilities/" + FACILITY_ID + "/audit-events";

        mockMvc.perform(get(path)
                        .with(facilityUser("operator-a", FACILITY_ID, "OPERATOR")))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
        mockMvc.perform(get(path)
                        .with(facilityUser("admin-a", FACILITY_ID, "ADMIN")))
                .andExpect(status().isOk())
                .andExpect(content().json("[]"));
        mockMvc.perform(get("/api/v1/facilities/" + SECOND_FACILITY + "/audit-events")
                        .with(facilityUser("admin-b", SECOND_FACILITY, "ADMIN")))
                .andExpect(status().isOk())
                .andExpect(content().json("[]"));
    }

    @Test
    void rejectsEveryImplementedRouteOutsideTheAdminsAssignedFacility() throws Exception {
        String receipt = "/parking-sessions/" + RECORD_ID + "/receipt";
        var routes = Map.of(
                HttpMethod.GET, List.of("/occupancy", "/occupancy/stream", "/reservations",
                        "/reservations/" + RECORD_ID, "/parking-sessions", "/parking-sessions/active",
                        receipt, "/audit-events"),
                HttpMethod.POST, List.of("/parking-sessions/entries", "/parking-sessions/exits"),
                HttpMethod.PUT, List.of("/reservations/" + RECORD_ID, receipt + "/adjustments/" + RECORD_ID),
                HttpMethod.DELETE, List.of("/reservations/" + RECORD_ID));

        mockMvc.perform(request(HttpMethod.HEAD, "/api/v1/facilities/" + FACILITY_ID + "/audit-events")
                        .with(facilityUser("operator-a", FACILITY_ID, "OPERATOR")))
                .andExpect(status().isForbidden());

        for (var pair : Map.of(FACILITY_ID, SECOND_FACILITY, SECOND_FACILITY, FACILITY_ID).entrySet()) {
            String subject = pair.getKey().equals(FACILITY_ID) ? "admin-a" : "admin-b";
            for (var route : routes.entrySet()) {
                for (String suffix : route.getValue()) {
                    mockMvc.perform(request(route.getKey(), "/api/v1/facilities/" + pair.getValue() + suffix)
                                    .with(facilityUser(subject, pair.getKey(), "ADMIN")))
                            .andExpect(status().isForbidden())
                            .andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
                }
            }
        }
    }

    @Test
    void requiresAWellFormedFacilityAssignmentAndDoesNotPromoteOperators() throws Exception {
        String path = "/api/v1/facilities/" + FACILITY_ID + "/audit-events";
        var admin = new SimpleGrantedAuthority("ROLE_ADMIN");
        var operator = new SimpleGrantedAuthority("ROLE_OPERATOR");
        mockMvc.perform(get(path).with(jwt().authorities(admin)))
                .andExpect(status().isForbidden());
        mockMvc.perform(get(path).with(jwt().authorities(admin)
                        .jwt(token -> token.claim("facility_roles", Map.of(FACILITY_ID, "ADMIN")))))
                .andExpect(status().isForbidden());
        mockMvc.perform(get(path).with(jwt().authorities(operator)
                        .jwt(token -> token.claim("facility_roles", Map.of(FACILITY_ID, List.of("ADMIN"))))))
                .andExpect(status().isForbidden());
        mockMvc.perform(get(path).with(jwt().authorities(admin, operator)
                        .jwt(token -> token.claim("facility_roles",
                                Map.of(FACILITY_ID, List.of("OPERATOR"), SECOND_FACILITY, List.of("ADMIN"))))))
                .andExpect(status().isForbidden());
    }

    private static JwtRequestPostProcessor facilityUser(String subject, String facility, String role) {
        return jwt().authorities(new SimpleGrantedAuthority("ROLE_" + role))
                .jwt(token -> token.subject(subject).claim("facility_roles", Map.of(facility, List.of(role))));
    }
}
