package com.jenish.smartparking.identity;

import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(properties = {
        "smart-parking.security.enabled=true",
        "spring.flyway.locations=classpath:db/migration,classpath:db/devdata"
})
@AutoConfigureMockMvc
@Testcontainers(disabledWithoutDocker = true)
class FacilityDataIsolationTest {

    private static final String FACILITY_A = "d936bb7d-3027-47aa-a47b-d04a37e07310";

    private static final String FACILITY_B = "ea7a411a-e748-49e6-92de-e86b050da367";

    private static final String ADJUSTMENT = """
            {"amountMinor":100,"reason":"OPERATIONAL_EXCEPTION","reasonDetail":"Synthetic review"}
            """;

    @Container
    @ServiceConnection
    static final PostgreSQLContainer DATABASE = new PostgreSQLContainer("postgres:17.5-alpine");

    @Autowired
    private MockMvc mvc;

    @Autowired
    private JdbcClient jdbc;

    @Autowired
    private ObjectMapper json;

    @MockitoBean
    private JwtDecoder decoder;

    @Test
    void confinesPersistedRecordsAndAdminActionsToTheirFacility() throws Exception {
        seedSecondFacility();
        var north = new Admin(FACILITY_A, "synthetic-north", "DEMO 611", 7200);
        var south = new Admin(FACILITY_B, "synthetic-south", "DEMO 612", 1);
        stubToken(north);
        stubToken(south);

        verifyFacilityDiscovery(north, south);
        var northRecords = createRecords(north);
        var southRecords = createRecords(south);

        verifyBoundary(north, south, southRecords);
        verifyBoundary(south, north, northRecords);
        verifyOwnRecords(north, northRecords);
        verifyOwnRecords(south, southRecords);
    }

    private void verifyFacilityDiscovery(Admin north, Admin south) throws Exception {
        String directory = "/api/v1/facilities";
        mvc.perform(get(directory)).andExpect(status().isUnauthorized());
        mvc.perform(auth(north, get(directory)))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value(north.facility()))
                .andExpect(jsonPath("$[0].name").value("Reference Tower"));
        mvc.perform(auth(south, get(directory))).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value(south.facility()));

        String mixed = "mixed-discovery";
        when(decoder.decode(mixed)).thenReturn(Jwt.withTokenValue(mixed)
                .header("alg", "RS256").subject(mixed)
                .claim("roles", List.of("OPERATOR"))
                .claim("facility_roles", Map.of(
                        north.facility(), List.of("OPERATOR"),
                        south.facility(), List.of("ADMIN"),
                        UUID.randomUUID().toString(), List.of("OPERATOR"),
                        "not-a-facility", List.of("OPERATOR")))
                .build());
        mvc.perform(get(directory).header("Authorization", "Bearer " + mixed))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value(north.facility()));
    }

    private Records createRecords(Admin admin) throws Exception {
        mvc.perform(auth(admin, get(path(admin, "/occupancy"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalSpaces").value(admin.spaces()));
        mvc.perform(auth(admin, post(path(admin, "/parking-sessions/entries")))
                        .header("Idempotency-Key", UUID.randomUUID())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"vehicleIdentifier":"%s","requiredSize":"SMALL"}
                                """.formatted(admin.vehicle())))
                .andExpect(status().isCreated());
        mvc.perform(auth(admin, get(path(admin, "/occupancy"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.occupiedSpaces").value(1));
        String exit = mvc.perform(auth(admin, post(path(admin, "/parking-sessions/exits")))
                        .header("Idempotency-Key", UUID.randomUUID())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"vehicleIdentifier":"%s"}
                                """.formatted(admin.vehicle())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("COMPLETED"))
                .andReturn().getResponse().getContentAsString();
        var result = json.readTree(exit);
        String session = result.path("sessionId").asText();
        String receipt = result.path("receipt").path("receiptId").asText();
        String reservation = UUID.randomUUID().toString();
        Instant start = Instant.now().plus(1, ChronoUnit.HOURS);
        mvc.perform(auth(admin, put(path(admin, "/reservations/" + reservation)))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"vehicleIdentifier":"%s","requiredSize":"SMALL","startsAt":"%s","endsAt":"%s"}
                                """.formatted(admin.vehicle(), start, start.plus(1, ChronoUnit.HOURS))))
                .andExpect(status().isCreated());
        mvc.perform(auth(admin, put(path(admin, receiptPath(session) + "/adjustments/" + UUID.randomUUID())))
                        .contentType(MediaType.APPLICATION_JSON).content(ADJUSTMENT))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.adjustedTotalMinor").value(100));
        return new Records(session, receipt, reservation);
    }

    private void verifyBoundary(Admin caller, Admin other, Records records) throws Exception {
        String foreignReservation = "/reservations/" + records.reservation();
        String foreignReceipt = receiptPath(records.session());
        for (String suffix : List.of("/occupancy", foreignReservation, foreignReceipt, "/audit-events")) {
            mvc.perform(auth(caller, get(path(other, suffix))))
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
        }
        mvc.perform(auth(caller, delete(path(other, foreignReservation))))
                .andExpect(status().isForbidden());

        mvc.perform(auth(caller, get(path(caller, foreignReservation))))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("RESERVATION_NOT_FOUND"));
        mvc.perform(auth(caller, delete(path(caller, foreignReservation))))
                .andExpect(status().isNotFound());
        mvc.perform(auth(caller, get(path(caller, foreignReceipt))))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("RECEIPT_NOT_FOUND"));
        mvc.perform(auth(caller, put(path(caller, foreignReceipt + "/adjustments/" + UUID.randomUUID())))
                        .contentType(MediaType.APPLICATION_JSON).content(ADJUSTMENT))
                .andExpect(status().isNotFound());
        for (String suffix : List.of("/parking-sessions", "/reservations")) {
            mvc.perform(auth(caller, get(path(caller, suffix)).param("vehicleIdentifier", other.vehicle())))
                    .andExpect(status().isOk())
                    .andExpect(content().json("[]"));
        }
    }

    private void verifyOwnRecords(Admin admin, Records records) throws Exception {
        mvc.perform(auth(admin, get(path(admin, "/reservations/" + records.reservation()))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("CONFIRMED"));
        mvc.perform(auth(admin, get(path(admin, receiptPath(records.session())))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.receiptId").value(records.receipt()))
                .andExpect(jsonPath("$.adjustedTotalMinor").value(100))
                .andExpect(jsonPath("$.adjustments.length()").value(1));
        mvc.perform(auth(admin, get(path(admin, "/audit-events"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].actorSubject").value(admin.subject()))
                .andExpect(jsonPath("$[0].targetId").value(records.receipt()));
    }

    private void stubToken(Admin admin) {
        when(decoder.decode(admin.subject())).thenReturn(Jwt.withTokenValue(admin.subject())
                .header("alg", "RS256")
                .subject(admin.subject())
                .claim("roles", List.of("ADMIN"))
                .claim("facility_roles", Map.of(admin.facility(), List.of("ADMIN")))
                .build());
    }

    private void seedSecondFacility() {
        UUID floor = UUID.randomUUID();
        UUID zone = UUID.randomUUID();
        jdbc.sql("INSERT INTO facilities (id, name) VALUES (:id, 'South synthetic garage')")
                .param("id", UUID.fromString(FACILITY_B)).update();
        jdbc.sql("INSERT INTO parking_floors (id, facility_id, floor_number) VALUES (:id, :facility, 1)")
                .param("id", floor).param("facility", UUID.fromString(FACILITY_B)).update();
        jdbc.sql("INSERT INTO parking_zones (id, floor_id, code) VALUES (:id, :floor, 'A')")
                .param("id", zone).param("floor", floor).update();
        jdbc.sql("""
                INSERT INTO parking_spaces (id, zone_id, space_number, size_class, operational_state)
                VALUES (:id, :zone, 1, 'SMALL', 'ACTIVE')
                """).param("id", UUID.randomUUID()).param("zone", zone).update();
    }

    private static MockHttpServletRequestBuilder auth(Admin admin, MockHttpServletRequestBuilder request) {
        return request.header("Authorization", "Bearer " + admin.subject());
    }

    private static String path(Admin admin, String suffix) {
        return "/api/v1/facilities/" + admin.facility() + suffix;
    }

    private static String receiptPath(String session) {
        return "/parking-sessions/" + session + "/receipt";
    }

    private record Admin(String facility, String subject, String vehicle, int spaces) {
    }

    private record Records(String session, String receipt, String reservation) {
    }
}
