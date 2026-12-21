package com.jenish.smartparking.identity;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.authorization.AuthorizationManager;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtClaimValidator;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtDecoders;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationConverter;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.security.oauth2.server.resource.authentication.JwtGrantedAuthoritiesConverter;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.RequestAuthorizationContext;
import org.springframework.security.web.servlet.util.matcher.PathPatternRequestMatcher;
import tools.jackson.databind.ObjectMapper;

@Configuration(proxyBeanMethods = false)
public class SecurityConfiguration {

    private static final String FACILITY_PATH = "/api/v1/facilities/{facilityId}";

    private static final String ADJUSTMENT_PATH = FACILITY_PATH + "/parking-sessions/*/receipt/adjustments/*";

    private static final String AUDIT_PATH = FACILITY_PATH + "/audit-events";

    @Bean
    SecurityFilterChain securityFilterChain(
            HttpSecurity http,
            ObjectMapper objectMapper,
            @Value("${smart-parking.security.enabled:true}") boolean enabled) throws Exception {
        http.csrf(csrf -> csrf.disable());
        if (!enabled) {
            return http
                    .authorizeHttpRequests(authorize -> authorize.anyRequest().permitAll())
                    .build();
        }

        SecurityProblemWriter problems = new SecurityProblemWriter(objectMapper);
        var paths = PathPatternRequestMatcher.withDefaults();
        return http
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(authorize -> authorize
                        .requestMatchers("/actuator/health/**", "/openapi.yaml").permitAll()
                        .requestMatchers("/actuator/prometheus").hasRole("MONITOR")
                        .requestMatchers(paths.matcher(ADJUSTMENT_PATH), paths.matcher(AUDIT_PATH))
                                .access(facilityRole("ADMIN"))
                        .requestMatchers(paths.matcher(FACILITY_PATH + "/**"))
                                .access(facilityRole("OPERATOR", "ADMIN"))
                        .requestMatchers("/api/v1/**").denyAll()
                        .anyRequest().permitAll())
                .oauth2ResourceServer(resourceServer -> resourceServer.jwt(
                        jwt -> jwt.jwtAuthenticationConverter(jwtAuthenticationConverter())))
                .exceptionHandling(exceptions -> exceptions
                        .authenticationEntryPoint((request, response, exception) -> problems.write(
                                request,
                                response,
                                HttpStatus.UNAUTHORIZED.value(),
                                "Authentication required",
                                "A valid bearer token is required.",
                                "AUTHENTICATION_REQUIRED"))
                        .accessDeniedHandler((request, response, exception) -> problems.write(
                                request,
                                response,
                                HttpStatus.FORBIDDEN.value(),
                                "Access denied",
                                "The authenticated principal is not authorized for this resource.",
                                "ACCESS_DENIED")))
                .build();
    }

    private static AuthorizationManager<RequestAuthorizationContext> facilityRole(String... allowedRoles) {
        return (authentication, context) -> {
            String rawId = context.getVariables().get("facilityId");
            if (!(authentication.get() instanceof JwtAuthenticationToken token)
                    || !token.isAuthenticated() || rawId == null
                    || token.getToken().getSubject() == null || token.getToken().getSubject().isBlank()) {
                return new AuthorizationDecision(false);
            }

            String id;
            try {
                id = UUID.fromString(rawId).toString();
            } catch (IllegalArgumentException exception) {
                return new AuthorizationDecision(false);
            }

            Object claim = token.getToken().getClaims().get("facility_roles");
            if (!id.equalsIgnoreCase(rawId) || !(claim instanceof Map<?, ?> membership)
                    || !(membership.get(id) instanceof List<?> assignedRoles)) {
                return new AuthorizationDecision(false);
            }

            boolean allowed = List.of(allowedRoles).stream().anyMatch(role -> assignedRoles.contains(role)
                    && token.getAuthorities().stream().anyMatch(authority ->
                            authority.getAuthority().equals("ROLE_" + role)));
            return new AuthorizationDecision(allowed);
        };
    }

    @Bean
    @ConditionalOnProperty(name = "smart-parking.security.enabled", havingValue = "true")
    JwtDecoder jwtDecoder(
            @Value("${smart-parking.security.issuer-uri:}") String issuerUri,
            @Value("${smart-parking.security.audience:}") String audience) {
        if (issuerUri.isBlank()) {
            throw new IllegalStateException("OIDC issuer URI is required when security is enabled");
        }
        OAuth2TokenValidator<Jwt> validator = accessTokenValidator(issuerUri, audience);
        NimbusJwtDecoder decoder = JwtDecoders.fromIssuerLocation(issuerUri);
        decoder.setJwtValidator(validator);
        return decoder;
    }

    static OAuth2TokenValidator<Jwt> accessTokenValidator(String issuerUri, String audience) {
        if (audience.isBlank()) {
            throw new IllegalStateException("OIDC API audience is required when security is enabled");
        }
        JwtClaimValidator<List<String>> audienceValidator =
                new JwtClaimValidator<>("aud", audiences -> audiences != null && audiences.contains(audience));
        return new DelegatingOAuth2TokenValidator<>(
                JwtValidators.createDefaultWithIssuer(issuerUri), audienceValidator);
    }

    static JwtAuthenticationConverter jwtAuthenticationConverter() {
        JwtGrantedAuthoritiesConverter authorities = new JwtGrantedAuthoritiesConverter();
        authorities.setAuthoritiesClaimName("roles");
        authorities.setAuthorityPrefix("ROLE_");
        JwtAuthenticationConverter converter = new JwtAuthenticationConverter();
        converter.setJwtGrantedAuthoritiesConverter(authorities);
        return converter;
    }
}
