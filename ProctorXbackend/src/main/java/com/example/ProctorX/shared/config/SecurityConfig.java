package com.example.ProctorX.Config;

import com.example.ProctorX.Entity.AuthEntity;
import com.example.ProctorX.Repository.AuthRepository;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseCookie;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.config.annotation.authentication.configuration.AuthenticationConfiguration;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.authority.mapping.GrantedAuthoritiesMapper;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.core.user.OAuth2UserAuthority;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.HttpStatusEntryPoint;
import org.springframework.security.web.authentication.logout.SecurityContextLogoutHandler;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.security.web.csrf.CsrfException;
import org.springframework.security.web.csrf.HttpSessionCsrfTokenRepository;
import org.springframework.security.web.csrf.XorCsrfTokenRequestAttributeHandler;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

@Configuration
@EnableMethodSecurity(prePostEnabled = true)
public class SecurityConfig {

    @Autowired
    private AuthRepository authRepository;

    @Autowired
    private OAuth2SuccessHandler oAuth2SuccessHandler;

    @Autowired(required = false)
    private com.example.ProctorX.Config.RedisCacheService redisCacheService;

    @Value("${app.frontend.url:http://localhost:5173}")
    private String frontendUrl;

    @Value("${app.cors.allowed-origins:}")
    private String additionalAllowedOrigins;

    @Value("${server.servlet.session.cookie.same-site:Lax}")
    private String cookieSameSite;

    @Value("${server.servlet.session.cookie.secure:true}")
    private boolean cookieSecure;

    @Value("${server.servlet.session.cookie.partitioned:false}")
    private boolean cookiePartitioned;

    // ===============================
    // CORS CONFIG
    // ===============================
    @Bean
    public CorsConfigurationSource corsConfigurationSource() {
        CorsConfiguration config = new CorsConfiguration();

        List<String> origins = new java.util.ArrayList<>(List.of(
                "http://localhost:5173",
                "http://localhost:5174",
                "http://localhost:5175",
                "http://127.0.0.1:5173"
        ));

        if (frontendUrl != null && !frontendUrl.isBlank()) {
            String trimmed = frontendUrl.trim().replaceAll("/+$", "");
            if (!origins.contains(trimmed)) {
                origins.add(trimmed);
            }
        }

        if (additionalAllowedOrigins != null && !additionalAllowedOrigins.isBlank()) {
            String[] customOrigins = additionalAllowedOrigins.split(",");
            for (String origin : customOrigins) {
                String clean = origin.trim();
                if (!clean.isEmpty() && !origins.contains(clean)) {
                    origins.add(clean);
                }
            }
        }

        config.setAllowedOriginPatterns(origins);

        config.setAllowedMethods(List.of(
                "GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"
        ));

        config.setAllowedHeaders(List.of(
                "*",
                "Authorization",
                "Content-Type",
                "X-XSRF-TOKEN",
                "X-Requested-With",
                "Accept",
                "Origin"
        ));
        config.setAllowCredentials(true);

        config.setExposedHeaders(List.of(
                "Authorization",
                "Content-Type",
                "X-EXAM-WARNING",
                "XSRF-TOKEN",
                "Set-Cookie"
        ));

        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", config);

        return source;
    }

    // ===============================
    // PASSWORD ENCODER
    // ===============================
    @Bean
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }

    // ===============================
    // SECURITY CONTEXT REPOSITORY
    // ===============================
    @Bean
    public SecurityContextRepository securityContextRepository() {
        return new HttpSessionSecurityContextRepository();
    }

    // ===============================
    // USER DETAILS SERVICE
    // ===============================
    @Bean
    public UserDetailsService userDetailsService() {
        return username -> {
            AuthEntity user = authRepository.findByEmail(username);

            if (user == null) {
                throw new UsernameNotFoundException(
                        "User not found with email: " + username
                );
            }

            return org.springframework.security.core.userdetails.User
                    .builder()
                    .username(user.getEmail())
                    .password(user.getPassword() != null ? user.getPassword() : "")
                    .roles(
                            user.getRole() == null
                                    ? "STUDENT"
                                    : user.getRole().name()
                    )
                    .build();
        };
    }

    // ===============================
    // OAUTH2 AUTHORITIES MAPPER
    // Maps Google OAuth2 user to their DB role authority
    // ===============================
    @Bean
    public GrantedAuthoritiesMapper grantedAuthoritiesMapper() {
        return authorities -> {
            Set<org.springframework.security.core.GrantedAuthority> mappedAuthorities = new HashSet<>(authorities);
            for (org.springframework.security.core.GrantedAuthority authority : authorities) {
                if (authority instanceof OAuth2UserAuthority oauth2Auth) {
                    Map<String, Object> attributes = oauth2Auth.getAttributes();
                    String email = (String) attributes.get("email");
                    if (email != null) {
                        AuthEntity user = authRepository.findByEmail(email);
                        if (user != null && user.getRole() != null) {
                            mappedAuthorities.add(new SimpleGrantedAuthority("ROLE_" + user.getRole().name()));
                        } else {
                            mappedAuthorities.add(new SimpleGrantedAuthority("ROLE_STUDENT"));
                        }
                    }
                }
            }
            return mappedAuthorities;
        };
    }

    // ===============================
    // AUTHENTICATION MANAGER
    // ===============================
    @Bean
    public AuthenticationManager authenticationManager(
            AuthenticationConfiguration config
    ) throws Exception {
        return config.getAuthenticationManager();
    }

    // ===============================
    // SECURITY FILTER CHAIN
    // ===============================
    @Bean
    public SecurityFilterChain securityFilterChain(HttpSecurity http) throws Exception {

        // Store CSRF secret strictly in server-side Redis HttpSession (not JS-readable cookies).
        // Frontend holds only the masked token in JS memory and sends it via X-XSRF-TOKEN.
        HttpSessionCsrfTokenRepository csrfTokenRepository = new HttpSessionCsrfTokenRepository();
        csrfTokenRepository.setHeaderName("X-XSRF-TOKEN");

        XorCsrfTokenRequestAttributeHandler requestHandler = new XorCsrfTokenRequestAttributeHandler();

        http
                .cors(cors -> cors.configurationSource(corsConfigurationSource()))

                // REST Exception Handling: return deterministic JSON 401 / 403 for SPAs
                .exceptionHandling(exceptions -> exceptions
                        .authenticationEntryPoint(new HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED))
                        .accessDeniedHandler((request, response, accessDeniedException) -> {
                            response.setStatus(HttpStatus.FORBIDDEN.value());
                            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
                            if (accessDeniedException instanceof CsrfException) {
                                response.getWriter().write("{\"error\":\"CSRF_INVALID\",\"message\":\"Invalid or missing CSRF token.\"}");
                            } else {
                                response.getWriter().write("{\"error\":\"FORBIDDEN\",\"message\":\"Access denied.\"}");
                            }
                            response.getWriter().flush();
                        })
                )

                // Enforce server-session CSRF on all authenticated /api/** endpoints.
                // Unauthenticated JSON auth entry endpoints are excluded so visitors do not get pre-login JSESSIONIDs.
                .csrf(csrf -> csrf
                        .csrfTokenRepository(csrfTokenRepository)
                        .csrfTokenRequestHandler(requestHandler)
                        .ignoringRequestMatchers(
                                "/api/Login",
                                "/api/Register",
                                "/api/auth/forgot-password",
                                "/api/auth/reset-password",
                                "/api/auth/oauth/exchange",
                                "/oauth2/**",
                                "/login/oauth2/**"
                        )
                )

                // Session Management
                .sessionManagement(session -> session
                        .sessionCreationPolicy(SessionCreationPolicy.IF_REQUIRED)
                        .sessionFixation(sessionFixation -> sessionFixation.migrateSession())
                )

                .securityContext(securityContext ->
                        securityContext.securityContextRepository(securityContextRepository())
                )

                // Authorization Rules
                .authorizeHttpRequests(auth -> auth
                        // Preflight
                        .requestMatchers(HttpMethod.OPTIONS, "/**").permitAll()

                        // Public APIs and OAuth
                        .requestMatchers(
                                "/",
                                "/api/Register",
                                "/api/Login",
                                "/api/check-username",
                                "/api/auth/check-username",
                                "/api/auth/csrf",
                                "/api/auth/forgot-password",
                                "/api/auth/validate-reset-token",
                                "/api/auth/reset-password",
                                "/api/auth/oauth/exchange",
                                "/api/public/**",
                                "/api/organizations",
                                "/oauth2/**",
                                "/login/oauth2/**",
                                "/css/**",
                                "/js/**",
                                "/error"
                        ).permitAll()

                        // Explicit Logout Endpoint
                        .requestMatchers("/api/auth/logout", "/logout", "/api/logout").permitAll()

                        // Admin, Super Admin, College Admin & Coordinator role-restricted endpoints
                        .requestMatchers("/api/super-admin/**").hasAnyRole("ADMIN", "SUPER_ADMIN")
                        .requestMatchers("/api/organization/**").hasAnyRole("ADMIN", "SUPER_ADMIN", "COLLEGE_ADMIN")
                        .requestMatchers("/api/admin/billing/**", "/api/payment/**").hasAnyRole("ADMIN", "SUPER_ADMIN", "COLLEGE_ADMIN")
                        .requestMatchers("/api/admin/users", "/api/admin/users/**", "/api/admin/approve/**", "/api/admin/approve-coordinator/**", "/api/admin/approve-student-college/**").hasAnyRole("ADMIN", "SUPER_ADMIN", "COLLEGE_ADMIN")
                        .requestMatchers("/api/coordinator/**").hasAnyRole("COORDINATOR", "ADMIN", "SUPER_ADMIN")
                        .requestMatchers("/api/admin/**").hasAnyRole("ADMIN", "SUPER_ADMIN", "COLLEGE_ADMIN", "COORDINATOR")

                        // Student role-restricted endpoints
                        .requestMatchers("/api/student/**").hasAnyRole("STUDENT", "ADMIN")

                        // Protected general API endpoints
                        .requestMatchers("/api/me", "/api/code-execution/**", "/api/**").authenticated()

                        .anyRequest().authenticated()
                )

                // GOOGLE OAUTH2 LOGIN
                .oauth2Login(oauth -> oauth
                        .userInfoEndpoint(userInfo -> userInfo
                                .userAuthoritiesMapper(grantedAuthoritiesMapper())
                        )
                        .successHandler(oAuth2SuccessHandler)
                )

                // EXPLICIT LOGOUT CONFIGURATION
                .logout(logout -> logout
                        .logoutUrl("/api/auth/logout")
                        .addLogoutHandler(new SecurityContextLogoutHandler())
                        .logoutSuccessHandler((request, response, authentication) -> {
                            HttpSession session = request.getSession(false);
                            if (session != null) {
                                session.invalidate();
                            }
                            if (redisCacheService != null && authentication != null) {
                                try {
                                    AuthEntity user = authRepository.findByEmail(authentication.getName());
                                    if (user != null) {
                                        redisCacheService.delete("proctorx:user_active_session:" + user.getId());
                                    }
                                } catch (Exception ignored) {}
                            }
                            SecurityContextHolder.clearContext();

                            boolean useSameSiteNone = "None".equalsIgnoreCase(cookieSameSite);
                            ResponseCookie jsessionCookie = ResponseCookie.from("JSESSIONID", "")
                                    .path("/")
                                    .maxAge(0)
                                    .httpOnly(true)
                                    .sameSite(useSameSiteNone ? "None" : "Lax")
                                    .secure(cookieSecure)
                                    .partitioned(useSameSiteNone && cookieSecure && cookiePartitioned)
                                    .build();

                            ResponseCookie xsrfCookie = ResponseCookie.from("XSRF-TOKEN", "")
                                    .path("/")
                                    .maxAge(0)
                                    .httpOnly(false)
                                    .sameSite(useSameSiteNone ? "None" : "Lax")
                                    .secure(cookieSecure)
                                    .build();

                            response.addHeader(HttpHeaders.SET_COOKIE, jsessionCookie.toString());
                            response.addHeader(HttpHeaders.SET_COOKIE, xsrfCookie.toString());

                            response.setStatus(HttpServletResponse.SC_OK);
                            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
                            response.getWriter().write("{\"message\":\"Logged out successfully\"}");
                            response.getWriter().flush();
                        })
                        .invalidateHttpSession(true)
                        .clearAuthentication(true)
                        .deleteCookies("JSESSIONID", "XSRF-TOKEN")
                )

                // Disable default basic auth & form login
                .httpBasic(httpBasic -> httpBasic.disable())
                .formLogin(form -> form.disable());

        return http.build();
    }
}