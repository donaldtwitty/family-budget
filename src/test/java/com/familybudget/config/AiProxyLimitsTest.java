package com.familybudget.config;

import com.familybudget.auth.AuthService;
import com.familybudget.auth.AuthUser;
import com.familybudget.controller.AiController;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;

import java.net.URI;

import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** The AI proxy spends the server's own Claude key, so only signed-in people, the app's models and sizes. */
@WebMvcTest(AiController.class)
@Import(SecurityConfig.class)
@TestPropertySource(properties = "anthropic.api.key=test-key-not-real")
class AiProxyLimitsTest {

    @Autowired MockMvc mvc;
    @MockBean AuthService auth;

    @BeforeEach
    void signedIn() {
        when(auth.resolveSession("S")).thenReturn(new AuthUser("u1", 1L));
    }

    private void expectRefused(String body) throws Exception {
        mvc.perform(post("/api/ai/proxy").header("Authorization", "Bearer S")
                .contentType(MediaType.APPLICATION_JSON).content(body))
           .andExpect(status().isBadRequest());
    }

    @Test
    void needsSignIn() throws Exception {
        mvc.perform(post("/api/ai/proxy").contentType(MediaType.APPLICATION_JSON).content("{}"))
           .andExpect(status().isUnauthorized());
    }

    @Test
    void encodedPathDoesNotSkipTheCheck() throws Exception {
        mvc.perform(get(URI.create("/%61pi/households/h1/data"))).andExpect(status().is4xxClientError());
    }

    @Test
    void onlyTheAppsOwnModelsAndSizes() throws Exception {
        expectRefused("{\"model\":\"claude-opus-4\",\"max_tokens\":100,\"messages\":[]}");
        expectRefused("{\"max_tokens\":100,\"messages\":[]}");
        expectRefused("{\"model\":\"claude-sonnet-4-6\",\"max_tokens\":100000,\"messages\":[]}");
        expectRefused("{\"model\":\"claude-sonnet-4-6\",\"messages\":[]}");
        expectRefused("not json");
    }
}
