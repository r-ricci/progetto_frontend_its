<script setup lang="ts">
import { onMounted, reactive, ref } from "vue";
import { apiRequest, ApiError } from "../services/api";
import { useLiveRefresh } from "../composables/use-live-refresh";
import type { ExceptionalClosure, HolidayPeriod, OpeningHours, SchoolYearSettings } from "../types";
import { formatMinute, weekdayName } from "../utils/time";

interface HoursForm {
  openTime: string;
  closeTime: string;
}

const settings = ref<SchoolYearSettings | null>(null);
const hours = ref<OpeningHours[]>([]);
const holidays = ref<HolidayPeriod[]>([]);
const closures = ref<ExceptionalClosure[]>([]);
const hoursForm = reactive<Record<number, HoursForm>>({});
const yearForm = reactive({ startDate: "", endDate: "" });
const holidayForm = reactive({ label: "", startDate: "", endDate: "" });
const closureForm = reactive({ label: "", date: "" });
const editingHoliday = ref<HolidayPeriod | null>(null);
const editingClosure = ref<ExceptionalClosure | null>(null);
const error = ref("");
const notice = ref("");
const loading = ref(false);

for (let day = 1; day <= 7; day += 1) {
  hoursForm[day] = { openTime: "", closeTime: "" };
}

function showError(reason: unknown, fallback: string): void {
  error.value = reason instanceof ApiError ? reason.message : fallback;
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = "";
  try {
    const [year, hourRows, holidayRows, closureRows] = await Promise.all([
      apiRequest<SchoolYearSettings>("/school-year"),
      apiRequest<OpeningHours[]>("/opening-hours"),
      apiRequest<HolidayPeriod[]>("/holidays"),
      apiRequest<ExceptionalClosure[]>("/closures"),
    ]);
    settings.value = year;
    yearForm.startDate = year.startDate;
    yearForm.endDate = year.endDate;
    hours.value = hourRows;
    holidays.value = holidayRows;
    closures.value = closureRows;
    for (let day = 1; day <= 7; day += 1) {
      const current = hourRows.find((row) => row.weekday === day);
      hoursForm[day] = current
        ? { openTime: formatMinute(current.openMinute), closeTime: formatMinute(current.closeMinute) }
        : { openTime: "", closeTime: "" };
    }
  } catch (reason) {
    showError(reason, "Impossibile caricare le impostazioni del calendario.");
  } finally {
    loading.value = false;
  }
}

function confirmMutation(question: string): boolean {
  return window.confirm(question);
}

async function saveYear(): Promise<void> {
  if (!settings.value || !confirmMutation("Confermi la modifica delle date dell'anno scolastico?")) return;
  error.value = "";
  try {
    settings.value = await apiRequest<SchoolYearSettings>("/school-year", {
      method: "PUT",
      body: { ...yearForm },
      revision: settings.value.revision,
    });
    notice.value = "Date dell'anno scolastico aggiornate.";
    await load();
  } catch (reason) {
    showError(reason, "Impossibile aggiornare le date.");
  }
}

async function saveHours(day: number): Promise<void> {
  const current = hours.value.find((row) => row.weekday === day);
  if (!hoursForm[day]?.openTime || !hoursForm[day]?.closeTime) {
    error.value = "Inserisci l'orario di apertura e chiusura.";
    return;
  }
  if (!confirmMutation(`Confermi l'orario di apertura per ${weekdayName(day)}?`)) return;
  error.value = "";
  try {
    await apiRequest<OpeningHours>(`/opening-hours/${day}`, {
      method: "PUT",
      body: { weekday: day, ...hoursForm[day] },
      ...(current ? { revision: current.revision } : {}),
    });
    notice.value = `Orario di ${weekdayName(day)} aggiornato.`;
    await load();
  } catch (reason) {
    showError(reason, "Impossibile salvare l'orario.");
  }
}

async function removeHours(day: number): Promise<void> {
  const current = hours.value.find((row) => row.weekday === day);
  if (!current || !confirmMutation(`Confermi la chiusura della scuola il ${weekdayName(day)}?`)) return;
  error.value = "";
  try {
    await apiRequest<void>(`/opening-hours/${day}`, { method: "DELETE", revision: current.revision });
    notice.value = `Apertura rimossa per ${weekdayName(day)}.`;
    await load();
  } catch (reason) {
    showError(reason, "Impossibile rimuovere l'orario.");
  }
}

function startHolidayEdit(item?: HolidayPeriod): void {
  editingHoliday.value = item ?? null;
  Object.assign(holidayForm, item
    ? { label: item.label, startDate: item.startDate, endDate: item.endDate }
    : { label: "", startDate: "", endDate: "" });
}

async function saveHoliday(): Promise<void> {
  if (!confirmMutation(editingHoliday.value ? "Confermi le modifiche al periodo di vacanza?" : "Confermi l'inserimento del periodo di vacanza?")) return;
  error.value = "";
  try {
    const body = { ...holidayForm };
    if (editingHoliday.value) {
      await apiRequest<HolidayPeriod>(`/holidays/${editingHoliday.value.id}`, {
        method: "PUT", body, revision: editingHoliday.value.revision,
      });
    } else {
      await apiRequest<HolidayPeriod>("/holidays", { method: "POST", body });
    }
    startHolidayEdit();
    notice.value = "Periodo di vacanza salvato.";
    await load();
  } catch (reason) {
    showError(reason, "Impossibile salvare il periodo di vacanza.");
  }
}

async function removeHoliday(item: HolidayPeriod): Promise<void> {
  if (!confirmMutation(`Confermi l'eliminazione di «${item.label}»?`)) return;
  error.value = "";
  try {
    await apiRequest<void>(`/holidays/${item.id}`, { method: "DELETE", revision: item.revision });
    notice.value = "Periodo di vacanza eliminato.";
    await load();
  } catch (reason) {
    showError(reason, "Impossibile eliminare il periodo.");
  }
}

function startClosureEdit(item?: ExceptionalClosure): void {
  editingClosure.value = item ?? null;
  Object.assign(closureForm, item ? { label: item.label, date: item.date } : { label: "", date: "" });
}

async function saveClosure(): Promise<void> {
  const question = editingClosure.value
    ? "Confermi la modifica del giorno di chiusura? Le assenze e i recuperi collegati saranno ricalcolati."
    : "Confermi il giorno di chiusura? Le lezioni ricorrenti di quella data genereranno minuti da recuperare.";
  if (!confirmMutation(question)) return;
  error.value = "";
  try {
    const body = { ...closureForm };
    if (editingClosure.value) {
      await apiRequest<ExceptionalClosure>(`/closures/${editingClosure.value.id}`, {
        method: "PUT", body, revision: editingClosure.value.revision,
      });
    } else {
      await apiRequest<ExceptionalClosure>("/closures", { method: "POST", body });
    }
    startClosureEdit();
    notice.value = "Giorno di chiusura salvato.";
    await load();
  } catch (reason) {
    showError(reason, "Impossibile salvare il giorno di chiusura.");
  }
}

async function removeClosure(item: ExceptionalClosure): Promise<void> {
  if (!confirmMutation(`Confermi l'eliminazione della chiusura «${item.label}»? Le assenze collegate saranno annullate.`)) return;
  error.value = "";
  try {
    await apiRequest<void>(`/closures/${item.id}`, { method: "DELETE", revision: item.revision });
    notice.value = "Giorno di chiusura eliminato.";
    await load();
  } catch (reason) {
    showError(reason, "Impossibile eliminare il giorno di chiusura.");
  }
}

onMounted(load);
useLiveRefresh(["school-year", "opening-hours", "holidays", "closures"], load);
</script>

<template>
  <section class="page-stack">
    <header class="page-intro">
      <div>
        <p class="eyebrow">DATE E DISPONIBILITÀ</p>
        <h2>Calendario scolastico</h2>
        <p class="muted">Imposta i limiti dell'anno, gli orari settimanali e le chiusure.</p>
      </div>
      <span v-if="settings?.timetableCompleted" class="status-pill status-warning">Orario completato</span>
    </header>

    <p v-if="error" class="notice notice-error" role="alert">{{ error }}</p>
    <p v-if="notice" class="notice notice-success" role="status">{{ notice }}</p>
    <p v-if="loading" class="muted" role="status">Caricamento del calendario…</p>

    <section class="panel">
      <div class="panel-heading">
        <div><p class="eyebrow">ANNO SCOLASTICO</p><h3>Periodo di validità</h3></div>
      </div>
      <form class="form-grid form-grid-narrow" @submit.prevent="saveYear">
        <label>Dal<input v-model="yearForm.startDate" type="date" required :disabled="settings?.timetableCompleted" /></label>
        <label>Al<input v-model="yearForm.endDate" type="date" required :disabled="settings?.timetableCompleted" /></label>
        <div class="form-actions"><button class="button button-primary" type="submit" :disabled="settings?.timetableCompleted">Salva date</button></div>
      </form>
    </section>

    <section class="panel">
      <div class="panel-heading">
        <div><p class="eyebrow">SETTIMANA TIPO</p><h3>Orari di apertura</h3></div>
        <span class="muted">L'orario di chiusura può essere 24:00.</span>
      </div>
      <div class="hours-list">
        <div v-for="day in 7" :key="day" class="hours-row">
          <strong>{{ weekdayName(day) }}</strong>
          <label>
            <span class="sr-only">Apertura {{ weekdayName(day) }}</span>
            <input v-model="hoursForm[day]!.openTime" type="text" inputmode="numeric" placeholder="09:00" pattern="(?:[01]\d|2[0-3]):[0-5]\d" aria-label="Apertura" />
          </label>
          <span class="time-separator">—</span>
          <label>
            <span class="sr-only">Chiusura {{ weekdayName(day) }}</span>
            <input v-model="hoursForm[day]!.closeTime" type="text" inputmode="numeric" placeholder="18:00" pattern="(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)" aria-label="Chiusura" />
          </label>
          <div class="row-actions">
            <span v-if="!hours.find((item) => item.weekday === day)" class="table-secondary">Chiuso</span>
            <button class="button button-quiet" type="button" @click="saveHours(day)">Salva</button>
            <button v-if="hours.find((item) => item.weekday === day)" class="button button-danger-quiet" type="button" @click="removeHours(day)">Chiudi</button>
          </div>
        </div>
      </div>
    </section>

    <section class="panel">
      <div class="panel-heading">
        <div><p class="eyebrow">VACANZE</p><h3>Periodi di chiusura</h3></div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Descrizione</th><th>Dal</th><th>Al</th><th><span class="sr-only">Azioni</span></th></tr></thead>
          <tbody>
            <tr v-for="item in holidays" :key="item.id">
              <td><strong>{{ item.label }}</strong></td><td>{{ item.startDate }}</td><td>{{ item.endDate }}</td>
              <td class="table-actions">
                <button class="button button-quiet" type="button" @click="startHolidayEdit(item)">Modifica</button>
                <button class="button button-danger-quiet" type="button" @click="removeHoliday(item)">Elimina</button>
              </td>
            </tr>
            <tr v-if="!holidays.length"><td colspan="4" class="empty-cell">Nessun periodo di vacanza.</td></tr>
          </tbody>
        </table>
      </div>
      <form class="form-grid form-grid-narrow section-form" @submit.prevent="saveHoliday">
        <label class="field-span-2">{{ editingHoliday ? "Modifica periodo" : "Nuovo periodo" }}<input v-model="holidayForm.label" maxlength="160" placeholder="Es. Vacanze di Natale" required /></label>
        <label>Dal<input v-model="holidayForm.startDate" type="date" required /></label>
        <label>Al<input v-model="holidayForm.endDate" type="date" required /></label>
        <div class="form-actions field-span-2">
          <button class="button button-primary" type="submit">{{ editingHoliday ? "Salva modifiche" : "Aggiungi periodo" }}</button>
          <button v-if="editingHoliday" class="button button-quiet" type="button" @click="startHolidayEdit()">Annulla</button>
        </div>
      </form>
    </section>

    <section class="panel">
      <div class="panel-heading">
        <div><p class="eyebrow">CHIUSURE STRAORDINARIE</p><h3>Giorni singoli</h3></div>
      </div>
      <p class="notice notice-info">Le lezioni ricorrenti in un giorno di chiusura generano automaticamente minuti da recuperare.</p>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Descrizione</th><th>Data</th><th><span class="sr-only">Azioni</span></th></tr></thead>
          <tbody>
            <tr v-for="item in closures" :key="item.id">
              <td><strong>{{ item.label }}</strong></td><td>{{ item.date }}</td>
              <td class="table-actions">
                <button class="button button-quiet" type="button" @click="startClosureEdit(item)">Modifica</button>
                <button class="button button-danger-quiet" type="button" @click="removeClosure(item)">Elimina</button>
              </td>
            </tr>
            <tr v-if="!closures.length"><td colspan="3" class="empty-cell">Nessuna chiusura straordinaria.</td></tr>
          </tbody>
        </table>
      </div>
      <form class="form-grid form-grid-narrow section-form" @submit.prevent="saveClosure">
        <label class="field-span-2">{{ editingClosure ? "Modifica chiusura" : "Nuova chiusura" }}<input v-model="closureForm.label" maxlength="160" placeholder="Es. Festa del patrono" required /></label>
        <label>Data<input v-model="closureForm.date" type="date" required /></label>
        <div class="form-actions field-span-2">
          <button class="button button-primary" type="submit">{{ editingClosure ? "Salva modifiche" : "Aggiungi chiusura" }}</button>
          <button v-if="editingClosure" class="button button-quiet" type="button" @click="startClosureEdit()">Annulla</button>
        </div>
      </form>
    </section>
  </section>
</template>
