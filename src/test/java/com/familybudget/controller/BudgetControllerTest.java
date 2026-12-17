package com.familybudget.controller;

import com.familybudget.config.SecurityConfig;
import com.familybudget.service.BudgetService;
import com.familybudget.service.BudgetService.SaveResult;
import com.familybudget.service.BudgetService.Snapshot;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * Slice tests for BudgetController.
 * Uses @WebMvcTest so only the web layer is loaded — BudgetService is mocked.
 */
@WebMvcTest(BudgetController.class)
@Import(SecurityConfig.class)
class BudgetControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockBean
    private BudgetService budgetService;

    // ── GET /api/health ───────────────────────────────────────────────────────

    @Test
    @DisplayName("GET /api/health returns 200 with ok status")
    void health_returns200() throws Exception {
        mockMvc.perform(get("/api/health").accept(MediaType.APPLICATION_JSON))
               .andExpect(status().isOk())
               .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
               .andExpect(jsonPath("$.status").value("ok"));
    }

    // ── GET /api/data ─────────────────────────────────────────────────────────

    @Test
    @DisplayName("GET /api/data returns 200 with JSON when data exists")
    void getData_returnsStoredJson() throws Exception {
        String payload = "{\"bills\":[],\"income\":[],\"goals\":[],\"debts\":[],\"spending\":[],\"paid\":{}}";
        when(budgetService.load()).thenReturn(new Snapshot(payload, "r1"));

        mockMvc.perform(get("/api/data").accept(MediaType.APPLICATION_JSON))
               .andExpect(status().isOk())
               .andExpect(content().json(payload));
    }

    @Test
    @DisplayName("GET /api/data returns 204 when no data exists yet (first launch)")
    void getData_returns204WhenEmpty() throws Exception {
        when(budgetService.load()).thenReturn(new Snapshot(null, "none"));

        mockMvc.perform(get("/api/data").accept(MediaType.APPLICATION_JSON))
               .andExpect(status().isNoContent());
    }

    // ── PUT /api/data ─────────────────────────────────────────────────────────

    @Test
    @DisplayName("PUT /api/data returns 200 and delegates to service")
    void saveData_returns200() throws Exception {
        String payload = "{\"bills\":[],\"income\":[],\"goals\":[],\"debts\":[],\"spending\":[],\"paid\":{}}";
        when(budgetService.save(payload, "r1")).thenReturn(new SaveResult(true, new Snapshot(payload, "r2")));

        mockMvc.perform(put("/api/data")
                   .header("X-Budget-Revision", "r1")
                   .contentType(MediaType.APPLICATION_JSON)
                   .content(payload))
               .andExpect(status().isOk())
               .andExpect(header().string("X-Budget-Revision", "r2"))
               .andExpect(jsonPath("$.status").value("saved"));

        verify(budgetService, times(1)).save(payload, "r1");
    }

    @Test
    @DisplayName("PUT /api/data with blank body returns 400")
    void saveData_blankBody_returns400() throws Exception {
        doThrow(new IllegalArgumentException("AppData payload must not be empty"))
            .when(budgetService).save(anyString(), anyString());

        mockMvc.perform(put("/api/data")
                   .header("X-Budget-Revision", "r1")
                   .contentType(MediaType.APPLICATION_JSON)
                   .content("{}"))
               .andExpect(status().isBadRequest());
    }

    @Test
    @DisplayName("PUT /api/data error response has correct JSON shape: timestamp, status, error, message")
    void saveData_errorResponseBodyHasCorrectShape() throws Exception {
        doThrow(new IllegalArgumentException("AppData payload must not be empty"))
            .when(budgetService).save(anyString(), anyString());

        mockMvc.perform(put("/api/data")
                   .header("X-Budget-Revision", "r1")
                   .contentType(MediaType.APPLICATION_JSON)
                   .content("{}"))
               .andExpect(status().isBadRequest())
               .andExpect(jsonPath("$.status").value(400))
               .andExpect(jsonPath("$.error").value("Bad Request"))
               .andExpect(jsonPath("$.message").value("AppData payload must not be empty"))
               .andExpect(jsonPath("$.timestamp").exists());
    }

    @Test
    @DisplayName("PUT /api/data with wrong Content-Type returns 415 Unsupported Media Type")
    void saveData_wrongContentType_returns415() throws Exception {
        mockMvc.perform(put("/api/data")
                   .contentType(MediaType.TEXT_PLAIN)
                   .content("some text"))
               .andExpect(status().isUnsupportedMediaType());
    }

    @Test
    @DisplayName("POST /api/data (wrong HTTP method) returns 405 Method Not Allowed")
    void postToDataEndpoint_returns405() throws Exception {
        mockMvc.perform(post("/api/data")
                   .contentType(MediaType.APPLICATION_JSON)
                   .content("{}"))
               .andExpect(status().isMethodNotAllowed());
    }

    @Test
    @DisplayName("GET /api/data returns 500 when service throws an unexpected exception")
    void getData_serviceThrowsRuntimeException_returns500() throws Exception {
        when(budgetService.load()).thenThrow(new RuntimeException("DB connection lost"));

        mockMvc.perform(get("/api/data").accept(MediaType.APPLICATION_JSON))
               .andExpect(status().isInternalServerError())
               .andExpect(jsonPath("$.status").value(500))
               .andExpect(jsonPath("$.message").value("An unexpected error occurred"));
    }

    @Test
    @DisplayName("GET to a path not matched by any security rule returns 403")
    void requestToUnknownPath_returns403() throws Exception {
        mockMvc.perform(get("/some/path/not/in/security/rules"))
               .andExpect(status().isForbidden());
    }

    @Test
    @DisplayName("PUT /api/data from an out-of-date device returns 409 with the current document")
    void saveData_staleRevision_returns409() throws Exception {
        when(budgetService.save("{}", "old"))
            .thenReturn(new SaveResult(false, new Snapshot("{\"bills\":[1]}", "new")));

        mockMvc.perform(put("/api/data").header("X-Budget-Revision", "old")
                   .contentType(MediaType.APPLICATION_JSON).content("{}"))
               .andExpect(status().isConflict())
               .andExpect(header().string("X-Budget-Revision", "new"))
               .andExpect(content().json("{\"bills\":[1]}"));
    }

    @Test
    @DisplayName("PUT /api/data without a revision is refused and writes nothing")
    void saveData_noRevision_returns428() throws Exception {
        mockMvc.perform(put("/api/data").contentType(MediaType.APPLICATION_JSON).content("{}"))
               .andExpect(status().isPreconditionRequired());
        verifyNoInteractions(budgetService);
    }
}
