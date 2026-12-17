package com.familybudget.config;

import com.familybudget.controller.AiController;
import com.familybudget.controller.BudgetController;
import com.familybudget.service.BudgetService;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;

import java.net.URI;

import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** The household's data must never be readable without the access code in production. */
class AccessCodeTest {

    private static final String CODE = "correct-horse-battery";

    @Nested
    @WebMvcTest({BudgetController.class, AiController.class})
    @Import(SecurityConfig.class)
    @TestPropertySource(properties = {"budget.api.token=" + CODE, "anthropic.api.key="})
    class WithCode {
        @Autowired MockMvc mvc;
        @MockBean BudgetService service;

        @Test
        void dataNeedsTheCode() throws Exception {
            when(service.load()).thenReturn(new BudgetService.Snapshot("{}", "r1"));
            mvc.perform(get("/api/data")).andExpect(status().isUnauthorized());
            mvc.perform(get("/api/data").header("Authorization", "Bearer wrong")).andExpect(status().isUnauthorized());
            mvc.perform(get("/api/data").header("Authorization", "Bearer " + CODE)).andExpect(status().isOk());
        }

        @Test
        void encodedPathDoesNotSkipTheCheck() throws Exception {
            mvc.perform(get(URI.create("/%61pi/data"))).andExpect(status().is4xxClientError());
        }

        @Test
        void aiProxyNeedsTheCode() throws Exception {
            mvc.perform(post("/api/ai/proxy").contentType(MediaType.APPLICATION_JSON).content("{}"))
               .andExpect(status().isUnauthorized());
        }

        @Test
        void tooManyWrongCodesShutsThatVisitorOut() throws Exception {
            when(service.load()).thenReturn(new BudgetService.Snapshot("{}", "r1"));
            for (int i = 0; i < 10; i++) {
                mvc.perform(get("/api/data").header("Authorization", "Bearer guess" + i).with(from("198.51.100.7")))
                   .andExpect(status().isUnauthorized());
            }
            mvc.perform(get("/api/data").header("Authorization", "Bearer " + CODE).with(from("198.51.100.7")))
               .andExpect(status().isTooManyRequests())
               .andExpect(header().exists("Retry-After"));
            mvc.perform(get("/api/data").header("Authorization", "Bearer " + CODE).with(from("198.51.100.8")))
               .andExpect(status().isOk());
        }

        @Test
        void healthStaysPublic() throws Exception {
            mvc.perform(get("/api/health")).andExpect(status().isOk());
        }
    }

    @Nested
    @WebMvcTest(AiController.class)
    @Import(SecurityConfig.class)
    @TestPropertySource(properties = {"budget.api.token=" + CODE, "anthropic.api.key=test-key-not-real"})
    class AiProxyLimits {
        @Autowired MockMvc mvc;

        private void expectRefused(String body) throws Exception {
            mvc.perform(post("/api/ai/proxy").header("Authorization", "Bearer " + CODE)
                    .contentType(MediaType.APPLICATION_JSON).content(body))
               .andExpect(status().isBadRequest());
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

    @Nested
    @WebMvcTest(BudgetController.class)
    @Import(SecurityConfig.class)
    @ActiveProfiles("prod")
    @TestPropertySource(properties = {"budget.api.token=", "DATABASE_URL=postgresql://u:p@localhost/none"})
    class ProductionWithoutCode {
        @Autowired MockMvc mvc;
        @MockBean BudgetService service;

        @Test
        void isLockedNotOpen() throws Exception {
            mvc.perform(get("/api/data")).andExpect(status().isServiceUnavailable());
            mvc.perform(get("/api/data").header("Authorization", "Bearer ")).andExpect(status().isServiceUnavailable());
            mvc.perform(get("/api/health")).andExpect(status().isOk());
        }
    }

    /** Makes a request look like it came from the given address. */
    private static org.springframework.test.web.servlet.request.RequestPostProcessor from(String address) {
        return request -> { request.setRemoteAddr(address); return request; };
    }
}
