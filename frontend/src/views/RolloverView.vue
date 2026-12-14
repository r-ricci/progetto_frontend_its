<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { apiRequest, ApiError } from "../services/api";
import { useLiveRefresh } from "../composables/use-live-refresh";
import type { SchoolYearSettings, YearConfirmations, YearRegistry } from "../types";

const years = ref<YearRegistry[]>([]);
const settings = ref<SchoolYearSettings | null>(null);
const selectedYear = ref("");
const confirmations = ref<YearConfirmations | null>(null);
const error = ref("");
const notice = ref("");
const loading = ref(false);
const creatingYear = ref(false);
const backupConfirmed = ref(false);
const yearForm = reactive({ year: "", startDate: "", endDate: "" });

const activeYear = computed(() => years.value.find((item) => item.status === "active") ?? null);
const archivedYears = computed(() => years.value.filter((item) => item.status === "archived"));
const selectedIsActive = computed(() => selectedYear.value === activeYear.value?.year);

function showError(reason: unknown, fallback: string): void {
  error.value = reason instanceof ApiError ? reason.message : fallback;
}

async function loadConfirmations(year: string): Promise<void> {
  if (!year) {
    confirmations.value = null;
    return;
  }
  confirmations.value = await apiRequest<YearConfirmations>(`/years/${year}/confirmations`);
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = "";
  try {
    years.value = await apiRequest<YearRegistry[]>("/years");
    const active = years.value.find((item) => item.status === "active");
    settings.value = null;
    if (active) {
      try {
        settings.value = await apiRequest<SchoolYearSettings>("/school-year");
      } catch (reason) {
        if (!(reason instanceof ApiError) || reason.status !== 503) throw reason;
      }
    }
    if (!selectedYear.value || !years.value.some((item) => item.year === selectedYear.value)) {
      selectedYear.value = active?.year ?? years.value[0]?.year ?? "";
    }
    await loadConfirmations(selectedYear.value);
  } catch (reason) {
    showError(reason, "Impossibile caricare lo stato delle annate.");
  } finally {
    loading.value = false;
  }
}

async function selectYear(): Promise<void> {
  error.value = "";
  try {
    await loadConfirmations(selectedYear.value);
    backupConfirmed.value = false;
  } catch (reason) {
    showError(reason, "Impossibile caricare le conferme dell'annata.");
  }
}

async function castCompletionVote(): Promise<void> {
  if (!activeYear.value || !confirmations.value || confirmations.value.timetableCompleted) return;
  const isLast = confirmations.value.completionConfirmations === 2 && !confirmations.value.completionConfirmedByCurrentAdmin;
  const prompt = isLast
    ? "Questa è la terza conferma: l'orario sarà completato subito e non sarà più modificabile. Continuare?"
    : "Confermi che l'orario dell'annata è completo?";
  if (!window.confirm(prompt)) return;
  error.value = "";
  try {
    await apiRequest(`/years/${activeYear.value.year}/timetable-completion/confirm`, {
      method: "POST",
      body: { targetYear: activeYear.value.year },
    });
    notice.value = isLast ? "Orario completato all'unanimità." : "Conferma registrata.";
    await load();
  } catch (reason) {
    showError(reason, "Impossibile registrare la conferma.");
  }
}

async function revokeCompletionVote(): Promise<void> {
  if (!activeYear.value || !confirmations.value) return;
  if (!window.confirm("Vuoi ritirare la tua conferma?")) return;
  error.value = "";
  try {
    await apiRequest(`/years/${activeYear.value.year}/timetable-completion/confirmation`, { method: "DELETE" });
    notice.value = "Conferma ritirata.";
    await load();
  } catch (reason) {
    showError(reason, "Impossibile ritirare la conferma.");
  }
}

async function createNextYear(): Promise<void> {
  if (!yearForm.year || !settings.value?.timetableCompleted) return;
  if (!window.confirm(`Confermi la creazione dell'annata ${yearForm.year}? Verranno trasferiti anagrafiche e saldi, non l'orario.`)) return;
  creatingYear.value = true;
  error.value = "";
  try {
    await apiRequest("/years", { method: "POST", body: { ...yearForm } });
    notice.value = `Annata ${yearForm.year} creata e attivata.`;
    yearForm.year = "";
    yearForm.startDate = "";
    yearForm.endDate = "";
    await load();
  } catch (reason) {
    showError(reason, "Impossibile creare la nuova annata.");
  } finally {
    creatingYear.value = false;
  }
}

async function downloadDatabase(year: string): Promise<void> {
  error.value = "";
  try {
    const blob = await apiRequest<Blob>(`/years/${year}/database`, { responseType: "blob" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `academic-year-${year}.sqlite`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notice.value = `Copia dell'annata ${year} scaricata.`;
  } catch (reason) {
    showError(reason, "Impossibile scaricare il database.");
  }
}

async function castDeletionVote(): Promise<void> {
  const year = selectedYear.value;
  if (!year || selectedIsActive.value || !backupConfirmed.value || !confirmations.value) return;
  const isLast = confirmations.value.deletionConfirmations === 2 && !confirmations.value.deletionConfirmedByCurrentAdmin;
  const prompt = isLast
    ? "Questa è la terza conferma: il database archiviato sarà eliminato subito e in modo definitivo. Confermi di averlo salvato su almeno due dischi?"
    : "Confermi la richiesta di eliminazione? Il database potrà essere cancellato solo con tre conferme.";
  if (!window.confirm(prompt)) return;
  error.value = "";
  try {
    await apiRequest(`/years/${year}/deletion/confirm`, {
      method: "POST",
      body: { targetYear: year, backupConfirmed: true },
    });
    backupConfirmed.value = false;
    notice.value = isLast ? `Database ${year} eliminato.` : "Conferma di eliminazione registrata.";
    await load();
  } catch (reason) {
    showError(reason, "Impossibile registrare la conferma di eliminazione.");
  }
}

async function revokeDeletionVote(): Promise<void> {
  const year = selectedYear.value;
  if (!year || !confirmations.value || !window.confirm("Vuoi ritirare la tua conferma di eliminazione?")) return;
  error.value = "";
  try {
    await apiRequest(`/years/${year}/deletion/confirmation`, { method: "DELETE" });
    notice.value = "Conferma di eliminazione ritirata.";
    await load();
  } catch (reason) {
    showError(reason, "Impossibile ritirare la conferma.");
  }
}

onMounted(load);
useLiveRefresh(["academic-years", "school-year", "students", "teachers"], load);
</script>

<template>
  <section class="page-stack">
    <header class="page-intro">
      <div>
        <p class="eyebrow">CHIUSURA E NUOVO INIZIO</p>
        <h2>Gestione delle annate</h2>
        <p class="muted">Le operazioni definitive richiedono la conferma di tutti e tre gli amministratori.</p>
      </div>
      <span v-if="activeYear" class="count-pill">Annata attiva · {{ activeYear.year }}</span>
    </header>

    <p v-if="error" class="notice notice-error" role="alert">{{ error }}</p>
    <p v-if="notice" class="notice notice-success" role="status">{{ notice }}</p>
    <p v-if="loading" class="muted" role="status">Caricamento delle annate…</p>

    <section v-if="activeYear" class="panel">
      <div class="panel-heading">
        <div><p class="eyebrow">ORARIO CORRENTE</p><h3>Conferma completamento</h3></div>
        <span class="status-pill" :class="settings?.timetableCompleted ? 'status-scheduled' : 'status-warning'">
          {{ settings?.timetableCompleted ? "Completato" : "In lavorazione" }}
        </span>
      </div>
      <p class="muted">
        Al completamento saranno rimossi gli allievi e gli insegnanti inutilizzati.
        La terza conferma rende subito definitiva l'operazione.
      </p>
      <div class="confirmation-row">
        <div class="vote-count"><strong>{{ confirmations?.completionConfirmations ?? 0 }} / 3</strong><span>conferme</span></div>
        <div class="vote-actions">
          <button
            v-if="!settings?.timetableCompleted && !confirmations?.completionConfirmedByCurrentAdmin"
            class="button button-primary"
            type="button"
            @click="castCompletionVote"
          >Conferma orario completo</button>
          <button
            v-if="!settings?.timetableCompleted && confirmations?.completionConfirmedByCurrentAdmin"
            class="button button-secondary"
            type="button"
            @click="revokeCompletionVote"
          >Ritira la mia conferma</button>
        </div>
      </div>
    </section>

    <section v-else class="panel">
      <h3>Nessuna annata attiva</h3>
      <p class="muted">La prima annata deve essere inizializzata dall'amministratore del server prima di poter usare queste funzioni.</p>
    </section>

    <section class="panel">
      <div class="panel-heading"><div><p class="eyebrow">NUOVA ANNATA</p><h3>Avvia il prossimo anno scolastico</h3></div></div>
      <p v-if="!settings?.timetableCompleted" class="notice notice-info">Completa prima l'orario corrente con tre conferme.</p>
      <form class="form-grid form-grid-narrow" @submit.prevent="createNextYear">
        <label>Codice annata<input v-model="yearForm.year" type="text" inputmode="numeric" pattern="\d{4}-\d{4}" placeholder="2027-2028" required :disabled="!settings?.timetableCompleted" /></label>
        <label>Data di inizio<input v-model="yearForm.startDate" type="date" required :disabled="!settings?.timetableCompleted" /></label>
        <label>Data di fine<input v-model="yearForm.endDate" type="date" required :disabled="!settings?.timetableCompleted" /></label>
        <div class="field-span-2 rollover-transfer">
          <strong>Vengono trasferiti</strong>
          <span>Allievi, insegnanti, aule, strumenti e minuti di recupero residui.</span>
          <span class="muted">L'orario e le assenze datate non vengono copiati.</span>
        </div>
        <div class="form-actions"><button class="button button-primary" type="submit" :disabled="creatingYear || !settings?.timetableCompleted">{{ creatingYear ? "Creazione…" : "Crea e attiva annata" }}</button></div>
      </form>
    </section>

    <section class="panel">
      <div class="panel-heading"><div><p class="eyebrow">ARCHIVIO</p><h3>Database delle annate</h3></div></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Annata</th><th>Stato</th><th>Backup</th><th>Eliminazione</th></tr></thead>
          <tbody>
            <tr v-for="year in years" :key="year.year">
              <td><strong>{{ year.year }}</strong></td>
              <td><span class="status-pill" :class="year.status === 'active' ? 'status-scheduled' : 'status-cancelled'">{{ year.status === "active" ? "Attiva" : "Archiviata" }}</span></td>
              <td><button class="button button-quiet" type="button" @click="downloadDatabase(year.year)">Scarica copia</button></td>
              <td>
                <span v-if="year.status === 'active'" class="muted">Annata attiva</span>
                <button v-else class="button button-quiet" type="button" @click="selectedYear = year.year; selectYear()">Gestisci eliminazione</button>
              </td>
            </tr>
            <tr v-if="!years.length"><td colspan="4" class="empty-cell">Nessun database registrato.</td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="archivedYears.length" class="panel panel-highlight">
      <div class="panel-heading"><div><p class="eyebrow">ELIMINAZIONE DEFINITIVA</p><h3>Conferme per un database archiviato</h3></div></div>
      <label class="field-inline">
        Annata
        <select v-model="selectedYear" @change="selectYear">
          <option v-for="year in archivedYears" :key="year.year" :value="year.year">{{ year.year }}</option>
        </select>
      </label>
      <div v-if="confirmations" class="confirmation-row">
        <div class="vote-count"><strong>{{ confirmations.deletionConfirmations }} / 3</strong><span>conferme</span></div>
        <div class="vote-actions">
          <button
            v-if="confirmations.deletionConfirmedByCurrentAdmin"
            class="button button-secondary"
            type="button"
            @click="revokeDeletionVote"
          >Ritira la mia conferma</button>
          <template v-else>
            <label class="check-row backup-check">
              <input v-model="backupConfirmed" type="checkbox" />
              Ho scaricato il database e ne ho conservato copie su almeno due dischi.
            </label>
            <button class="button button-danger" type="button" :disabled="!backupConfirmed" @click="castDeletionVote">
              Conferma eliminazione
            </button>
          </template>
        </div>
      </div>
      <p class="muted">Con la terza conferma il file e i suoi dati vengono eliminati immediatamente e in modo irreversibile.</p>
    </section>
  </section>
</template>
