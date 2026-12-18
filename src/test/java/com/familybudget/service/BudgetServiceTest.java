package com.familybudget.service;

import com.familybudget.model.AppDataEntity;
import com.familybudget.repository.AppDataRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.Optional;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * Unit tests for BudgetService — repository is mocked, no DB needed.
 */
@ExtendWith(MockitoExtension.class)
class BudgetServiceTest {

    @Mock
    private AppDataRepository repo;

    @InjectMocks
    private BudgetService service;

    private static final String HOUSEHOLD = "default";
    private static final String SAMPLE_JSON =
        "{\"bills\":[],\"income\":[],\"goals\":[],\"debts\":[],\"spending\":[],\"paid\":{}}";

    // ── loadData ──────────────────────────────────────────────────────────────

    @Test
    @DisplayName("loadData returns stored JSON when a row exists")
    void loadData_returnsStoredJson() {
        AppDataEntity entity = new AppDataEntity();
        entity.setData(SAMPLE_JSON);
        when(repo.findByHouseholdId(HOUSEHOLD)).thenReturn(Optional.of(entity));

        assertThat(service.load(HOUSEHOLD).data()).isEqualTo(SAMPLE_JSON);
        assertThat(service.load(HOUSEHOLD).revision()).isEqualTo("legacy"); // saved before revisions existed
    }

    @Test
    @DisplayName("loadData returns null when no row exists yet (first launch)")
    void loadData_returnsNullWhenAbsent() {
        when(repo.findByHouseholdId(HOUSEHOLD)).thenReturn(Optional.empty());

        assertThat(service.load(HOUSEHOLD)).isEqualTo(new BudgetService.Snapshot(null, BudgetService.NO_REVISION));
    }

    // ── saveData ──────────────────────────────────────────────────────────────

    @Test
    @DisplayName("saveData inserts a new row when none exists")
    void saveData_insertsNewEntity() {
        when(repo.findForUpdate(HOUSEHOLD)).thenReturn(Optional.empty());
        when(repo.save(any())).thenAnswer(inv -> inv.getArgument(0));

        service.save(HOUSEHOLD, SAMPLE_JSON, "none");

        ArgumentCaptor<AppDataEntity> captor = ArgumentCaptor.forClass(AppDataEntity.class);
        verify(repo).save(captor.capture());
        assertThat(captor.getValue().getData()).isEqualTo(SAMPLE_JSON);
        assertThat(captor.getValue().getHouseholdId()).isEqualTo(HOUSEHOLD);
    }

    @Test
    @DisplayName("saveData updates the existing row rather than inserting a duplicate")
    void saveData_updatesExistingEntity() {
        AppDataEntity existing = new AppDataEntity();
        existing.setHouseholdId(HOUSEHOLD);
        existing.setData("{\"old\":true}");
        existing.setRevision("r1");

        when(repo.findForUpdate(HOUSEHOLD)).thenReturn(Optional.of(existing));
        when(repo.save(any())).thenAnswer(inv -> inv.getArgument(0));

        service.save(HOUSEHOLD, SAMPLE_JSON, "r1");

        // Only one save call, and it carries the new payload
        ArgumentCaptor<AppDataEntity> captor = ArgumentCaptor.forClass(AppDataEntity.class);
        verify(repo, times(1)).save(captor.capture());
        assertThat(captor.getValue().getData()).isEqualTo(SAMPLE_JSON);
    }

    @Test
    @DisplayName("saveData throws IllegalArgumentException for null or blank input")
    void saveData_rejectsBlankPayload() {
        assertThatThrownBy(() -> service.save(HOUSEHOLD, null, "none"))
            .isInstanceOf(IllegalArgumentException.class);

        assertThatThrownBy(() -> service.save(HOUSEHOLD, "   ", "none"))
            .isInstanceOf(IllegalArgumentException.class);

        // Repository should never be touched when input is invalid
        verifyNoInteractions(repo);
    }

    @Test
    @DisplayName("saveData accepts a minimal non-blank payload like an empty JSON object")
    void saveData_acceptsMinimalNonBlankPayload() {
        when(repo.findForUpdate(HOUSEHOLD)).thenReturn(Optional.empty());
        when(repo.save(any())).thenAnswer(inv -> inv.getArgument(0));

        // "{}" is non-blank — service should accept it without throwing
        assertThatCode(() -> service.save(HOUSEHOLD, "{}", "none")).doesNotThrowAnyException();
        verify(repo).save(any());
    }

    @Test
    @DisplayName("save refuses to overwrite a revision the caller has not seen")
    void save_rejectsStaleRevision() {
        AppDataEntity existing = new AppDataEntity();
        existing.setData(SAMPLE_JSON);
        existing.setRevision("r2");
        when(repo.findForUpdate(HOUSEHOLD)).thenReturn(Optional.of(existing));

        BudgetService.SaveResult result = service.save(HOUSEHOLD, "{}", "r1");

        assertThat(result.saved()).isFalse();
        assertThat(result.current()).isEqualTo(new BudgetService.Snapshot(SAMPLE_JSON, "r2"));
        verify(repo, never()).save(any());
    }
}
