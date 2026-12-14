package com.jenish.smartparking.identity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jwt.Jwt;

class AccessTokenValidationTest {

    private static final String ISSUER = "https://identity.example.test";

    private static final String AUDIENCE = "parking-api";

    @Test
    void acceptsTheConfiguredApiAudience() {
        var validator = SecurityConfiguration.accessTokenValidator(ISSUER, AUDIENCE);
        var token = token().audience(List.of("another-api", AUDIENCE)).build();
        assertThat(validator.validate(token).hasErrors()).isFalse();
    }

    @Test
    void rejectsWrongOrMissingAudienceAndWrongIssuer() {
        var validator = SecurityConfiguration.accessTokenValidator(ISSUER, AUDIENCE);
        assertThat(validator.validate(token().audience(List.of("another-api")).build()).hasErrors()).isTrue();
        assertThat(validator.validate(token().build()).hasErrors()).isTrue();
        assertThat(validator.validate(token().issuer("https://other.example.test")
                .audience(List.of(AUDIENCE)).build()).hasErrors()).isTrue();
    }

    @Test
    void rejectsBlankAudienceConfiguration() {
        assertThatThrownBy(() -> SecurityConfiguration.accessTokenValidator(ISSUER, " "))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("audience");
    }

    private static Jwt.Builder token() {
        Instant now = Instant.now();
        return Jwt.withTokenValue("test-token")
                .header("alg", "RS256")
                .issuer(ISSUER)
                .subject("test-subject")
                .issuedAt(now.minusSeconds(10))
                .expiresAt(now.plusSeconds(60));
    }
}
