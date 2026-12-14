<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import FullCalendar from "@fullcalendar/vue3";
import type { CalendarOptions, EventContentArg } from "@fullcalendar/core";
import itLocale from "@fullcalendar/core/locales/it";
import interactionPlugin from "@fullcalendar/interaction";
import timeGridPlugin from "@fullcalendar/timegrid";
import { apiRequest, ApiError } from "../services/api";
import { useLiveRefresh } from "../composables/use-live-refresh";
import type {
  AvailabilitySlot,
  Classroom,
  Instrument,
  LessonPattern,
  OpeningHours,
  SchoolYearSettings,
  Student,
  Teacher,
} from "../types";
import { recurringLessonEvents } from "../utils/calendar-events";
import { currentDate, formatMinute, timeToMinute, weekdayName } from "../utils/time";

const patterns = ref<LessonPattern[]>([]);
const students = ref<Student[]>([]);
const teachers = ref<Teacher[]>([]);
const instruments = ref<Instrument[]>([]);
const classrooms = ref<Classroom[]>([]);
const openingHours = ref<OpeningHours[]>([]);
const settings = ref<SchoolYearSettings | null>(null);
const form = reactive({
  weekday: 1,
  startTime: "09:00",
  endTime: "09:30",
  studentId: "",
  teacherId: "",
  instrumentId: "",
  classroomId: "",
});
const editing = ref<LessonPattern | null>(null);
const selectedPatternId = ref("");
const absencePattern = ref<LessonPattern | null>(null);
const absenceForm = reactive({ date: currentDate(), kind: "teacher" as "teacher" | "student" });
const availabilityForm = reactive({ studentId: "", teacherId: "", instrumentId: "", durationMinutes: 30 });
const availabilitySlots = ref<AvailabilitySlot[]>([]);
const searchError = ref("");
const selectedOccurrencePatternId = ref("");
const occurrenceRange = reactive({ startDate: "", endDate: "" });
const occurrences = ref<{ date: string; startTime: string; endTime: string }[]>([]);
const busy = ref(false);
const error = ref("");
const notice = ref("");

const selectedPattern = computed(() =>
  patterns.value.find((pattern) => pattern.id === selectedPatternId.value) ?? null,
);
const calendarBounds = computed(() => {
  if (openingHours.value.length) {
    const earliest = Math.min(...openingHours.value.map((row) => row.openMinute));
    const latest = Math.max(...openingHours.value.map((row) => row.closeMinute));
    return {
      start: formatMinute(Math.floor(earliest / 60) * 60),
      end: formatMinute(Math.ceil(latest / 60) * 60),
    };
  }
  if (patterns.value.length) {
    const earliest = Math.min(...patterns.value.map((pattern) => pattern.startMinute));
    const latest = Math.max(...patterns.value.map((pattern) => pattern.endMinute));
    return {
      start: formatMinute(Math.floor(earliest / 60) * 60),
      end: formatMinute(Math.ceil(latest / 60) * 60),
    };
  }
  return { start: "08:00", end: "20:00" };
});

function renderEventContent(argument: EventContentArg): { domNodes: HTMLElement[] } {
  const content = document.createElement("div");
  content.className = "calendar-event-content";
  const name = document.createElement("strong");
  name.className = "calendar-event-student";
  name.textContent = argument.event.title;
  content.append(name);

  const details = argument.event.extendedProps.details;
  if (Array.isArray(details) && details.every((detail) => typeof detail === "string")) {
    const detail = document.createElement("span");
    detail.className = "calendar-event-detail";
    detail.textContent = details.join(" · ");
    content.append(detail);
  }
  return { domNodes: [content] };
}

const calendarOptions = computed<CalendarOptions>(() => ({
  plugins: [timeGridPlugin, interactionPlugin],
  initialView: "timeGridWeek",
  initialDate: currentDate(),
  locale: itLocale,
  firstDay: 1,
  weekends: true,
  allDaySlot: false,
  nowIndicator: true,
  expandRows: true,
  height: "auto",
  slotMinTime: calendarBounds.value.start,
  slotMaxTime: calendarBounds.value.end,
  slotDuration: "00:30:00",
  slotLabelInterval: "01:00",
  eventTimeFormat: { hour: "2-digit", minute: "2-digit", hour12: false },
  dayHeaderFormat: { weekday: "long" },
  headerToolbar: { left: "prev,next today", center: "title", right: "" },
  buttonText: { today: "Questa settimana" },
  businessHours: openingHours.value.map((hours) => ({
    daysOfWeek: [hours.weekday % 7],
    startTime: formatMinute(hours.openMinute),
    endTime: formatMinute(hours.closeMinute),
  })),
  events: recurringLessonEvents(
    patterns.value,
    studentName,
    teacherName,
    instrumentName,
    classroomName,
  ),
  eventContent: renderEventContent,
  eventClassNames: (argument) =>
    argument.event.extendedProps.patternId === selectedPatternId.value ? ["school-lesson-selected"] : [],
  eventClick: (argument) => {
    const patternId = argument.event.extendedProps.patternId;
    if (typeof patternId === "string") selectedPatternId.value = patternId;
  },
  dateClick: (argument) => {
    const minute = argument.date.getHours() * 60 + argument.date.getMinutes();
    const startMinute = Math.floor(minute / 5) * 5;
    const endMinute = Math.min(startMinute + 30, 1440);
    selectedPatternId.value = "";
    editing.value = null;
    Object.assign(form, {
      weekday: argument.date.getDay() || 7,
      startTime: formatMinute(startMinute),
      endTime: formatMinute(endMinute),
    });
    document.getElementById("lesson-editor")?.scrollIntoView({ behavior: "smooth", block: "start" });
  },
}));

async function load(): Promise<void> {
  error.value = "";
  try {
    const [patternRows, studentRows, teacherRows, instrumentRows, classroomRows, hours, year] = await Promise.all([
      apiRequest<LessonPattern[]>("/lesson-patterns"),
      apiRequest<Student[]>("/students"),
      apiRequest<Teacher[]>("/teachers"),
      apiRequest<Instrument[]>("/instruments"),
      apiRequest<Classroom[]>("/classrooms"),
      apiRequest<OpeningHours[]>("/opening-hours"),
      apiRequest<SchoolYearSettings>("/school-year"),
    ]);
    patterns.value = patternRows;
    students.value = studentRows;
    teachers.value = teacherRows;
    instruments.value = instrumentRows;
    classrooms.value = classroomRows;
    openingHours.value = hours;
    settings.value = year;
    if (!form.studentId && studentRows[0]) form.studentId = studentRows[0].id;
    if (!form.teacherId && teacherRows[0]) form.teacherId = teacherRows[0].id;
    if (!form.instrumentId && instrumentRows[0]) form.instrumentId = instrumentRows[0].id;
    if (!form.classroomId && classroomRows[0]) form.classroomId = classroomRows[0].id;
    if (!availabilityForm.studentId && studentRows[0]) availabilityForm.studentId = studentRows[0].id;
    if (!availabilityForm.teacherId && teacherRows[0]) availabilityForm.teacherId = teacherRows[0].id;
    if (!availabilityForm.instrumentId && instrumentRows[0]) availabilityForm.instrumentId = instrumentRows[0].id;
    if (!occurrenceRange.startDate && year) {
      occurrenceRange.startDate = year.startDate;
      occurrenceRange.endDate = year.endDate;
    }
  } catch (reason) {
    error.value = reason instanceof ApiError ? reason.message : "Impossibile caricare l'orario.";
  }
}

function studentName(id: string): string {
  return students.value.find((student) => student.id === id)?.name ?? "Allievo non disponibile";
}

function teacherName(id: string): string {
  return teachers.value.find((teacher) => teacher.id === id)?.name ?? "Insegnante non disponibile";
}

function instrumentName(id: string): string {
  return instruments.value.find((instrument) => instrument.id === id)?.name ?? "Strumento non disponibile";
}

function classroomName(id: string): string {
  return classrooms.value.find((classroom) => classroom.id === id)?.name ?? "Aula non disponibile";
}

function resetForm(): void {
  editing.value = null;
  Object.assign(form, {
    weekday: 1,
    startTime: "09:00",
    endTime: "09:30",
    studentId: students.value[0]?.id ?? "",
    teacherId: teachers.value[0]?.id ?? "",
    instrumentId: instruments.value[0]?.id ?? "",
    classroomId: classrooms.value[0]?.id ?? "",
  });
}

function edit(pattern: LessonPattern): void {
  selectedPatternId.value = pattern.id;
  editing.value = pattern;
  Object.assign(form, {
    weekday: pattern.weekday,
    startTime: pattern.startTime,
    endTime: pattern.endTime,
    studentId: pattern.studentId,
    teacherId: pattern.teacherId,
    instrumentId: pattern.instrumentId,
    classroomId: pattern.classroomId,
  });
  document.getElementById("lesson-editor")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function editSelectedPattern(): void {
  if (selectedPattern.value) edit(selectedPattern.value);
}

function startSelectedAbsence(): void {
  if (selectedPattern.value) startAbsence(selectedPattern.value);
}

function removeSelectedPattern(): void {
  if (selectedPattern.value) void removePattern(selectedPattern.value);
}

async function savePattern(): Promise<void> {
  if (!settings.value || settings.value.timetableCompleted) return;
  if (!settings.value.timetableQuickEdit && !window.confirm(editing.value
    ? "Confermi le modifiche alla lezione ricorrente?"
    : "Confermi l'inserimento della lezione ricorrente?")) return;
  busy.value = true;
  error.value = "";
  try {
    const body = { ...form };
    if (editing.value) {
      await apiRequest<LessonPattern>(`/lesson-patterns/${editing.value.id}`, {
        method: "PUT", body, revision: editing.value.revision,
      });
      notice.value = "Lezione aggiornata.";
    } else {
      await apiRequest<LessonPattern>("/lesson-patterns", { method: "POST", body });
      notice.value = "Lezione aggiunta all'orario.";
    }
    resetForm();
    await load();
  } catch (reason) {
    error.value = reason instanceof ApiError ? reason.message : "Impossibile salvare la lezione.";
  } finally {
    busy.value = false;
  }
}

async function removePattern(pattern: LessonPattern): Promise<void> {
  if (!settings.value?.timetableQuickEdit && !window.confirm(`Confermi la rimozione della lezione di ${studentName(pattern.studentId)}?`)) return;
  error.value = "";
  try {
    await apiRequest<void>(`/lesson-patterns/${pattern.id}`, {
      method: "DELETE", revision: pattern.revision,
    });
    notice.value = "Lezione rimossa o archiviata.";
    await load();
  } catch (reason) {
    error.value = reason instanceof ApiError ? reason.message : "Impossibile rimuovere la lezione.";
  }
}

async function toggleQuickEdit(event: Event): Promise<void> {
  const checkbox = event.target as HTMLInputElement;
  const enabled = checkbox.checked;
  if (!settings.value) return;
  const message = enabled
    ? "Attivando la modalità rapida, le modifiche all'orario non chiederanno conferma. Vuoi continuare?"
    : "Disattivare la modalità rapida e ripristinare le conferme per ogni modifica?";
  if (!window.confirm(message)) {
    checkbox.checked = !enabled;
    return;
  }
  error.value = "";
  try {
    const result = await apiRequest<{ enabled: boolean; revision: number }>("/timetable/quick-edit", {
      method: "PUT",
      body: { enabled },
      revision: settings.value.revision,
    });
    settings.value.timetableQuickEdit = result.enabled;
    settings.value.revision = result.revision;
  } catch (reason) {
    checkbox.checked = !enabled;
    error.value = reason instanceof ApiError ? reason.message : "Impossibile cambiare la modalità di conferma.";
  }
}

function startAbsence(pattern: LessonPattern): void {
  absencePattern.value = pattern;
  absenceForm.date = currentDate();
  absenceForm.kind = "teacher";
  error.value = "";
}

async function recordAbsence(): Promise<void> {
  if (!absencePattern.value) return;
  const typeLabel = absenceForm.kind === "teacher" ? "assenza dell'insegnante" : "assenza dell'allievo";
  if (!window.confirm(`Confermi la registrazione di ${typeLabel} per il ${absenceForm.date}?`)) return;
  error.value = "";
  try {
    await apiRequest(`/lesson-patterns/${absencePattern.value.id}/absences`, {
      method: "POST",
      body: { date: absenceForm.date, kind: absenceForm.kind },
    });
    absencePattern.value = null;
    notice.value = "Assenza registrata.";
    await load();
  } catch (reason) {
    error.value = reason instanceof ApiError ? reason.message : "Impossibile registrare l'assenza.";
  }
}

async function searchWeeklyAvailability(): Promise<void> {
  searchError.value = "";
  availabilitySlots.value = [];
  try {
    const query = new URLSearchParams({
      studentId: availabilityForm.studentId,
      teacherId: availabilityForm.teacherId,
      instrumentId: availabilityForm.instrumentId,
      durationMinutes: String(availabilityForm.durationMinutes),
    });
    const result = await apiRequest<{ slots: AvailabilitySlot[] }>(`/availability/weekly?${query}`);
    availabilitySlots.value = result.slots;
    if (!result.slots.length) searchError.value = "Nessuno spazio compatibile trovato con i criteri selezionati.";
  } catch (reason) {
    searchError.value = reason instanceof ApiError ? reason.message : "Impossibile cercare gli spazi liberi.";
  }
}

function useSlot(slot: AvailabilitySlot): void {
  const endMinute = timeToMinute(slot.earliestStart) + availabilityForm.durationMinutes;
  Object.assign(form, {
    weekday: slot.weekday ?? 1,
    startTime: slot.earliestStart,
    endTime: `${String(Math.floor(endMinute / 60)).padStart(2, "0")}:${String(endMinute % 60).padStart(2, "0")}`,
    studentId: availabilityForm.studentId,
    teacherId: availabilityForm.teacherId,
    instrumentId: availabilityForm.instrumentId,
    classroomId: slot.classroomId,
  });
  editing.value = null;
  document.getElementById("lesson-editor")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function loadOccurrences(): Promise<void> {
  if (!selectedOccurrencePatternId.value || !occurrenceRange.startDate || !occurrenceRange.endDate) return;
  error.value = "";
  try {
    const query = new URLSearchParams(occurrenceRange);
    occurrences.value = await apiRequest(`/lesson-patterns/${selectedOccurrencePatternId.value}/occurrences?${query}`);
  } catch (reason) {
    error.value = reason instanceof ApiError ? reason.message : "Impossibile caricare le date delle lezioni.";
  }
}

onMounted(load);
useLiveRefresh(["lesson-patterns", "opening-hours", "school-year", "students", "teachers", "classrooms", "instruments"], load);
</script>

<template>
  <section class="page-stack">
    <header class="page-intro">
      <div>
        <p class="eyebrow">SETTIMANA TIPO</p>
        <h2>Orario delle lezioni</h2>
        <p class="muted">Le modifiche sono verificate dal server per evitare sovrapposizioni e incompatibilità.</p>
      </div>
      <label class="mode-switch" :class="{ 'mode-switch-on': settings?.timetableQuickEdit }">
        <input type="checkbox" :checked="settings?.timetableQuickEdit" :disabled="settings?.timetableCompleted" @change="toggleQuickEdit" />
        <span><strong>Modifica rapida</strong><small>{{ settings?.timetableQuickEdit ? "Conferme disattivate per l'orario" : "Conferma ogni modifica" }}</small></span>
      </label>
    </header>

    <p v-if="settings?.timetableCompleted" class="notice notice-info">L'orario è stato completato e non può più essere modificato.</p>
    <p v-if="error" class="notice notice-error" role="alert">{{ error }}</p>
    <p v-if="notice" class="notice notice-success" role="status">{{ notice }}</p>

    <section class="panel">
      <div class="panel-heading">
        <div><p class="eyebrow">LEZIONI RICORRENTI</p><h3>Orario settimanale completo</h3></div>
        <span class="count-pill">{{ patterns.length }} lezioni</span>
      </div>
      <p v-if="!openingHours.length" class="notice notice-info">
        Non sono ancora configurati gli orari di apertura. La griglia mostra le lezioni esistenti; imposta gli orari nel Calendario.
      </p>
      <p class="calendar-help">Seleziona una lezione per gestirla. Seleziona uno spazio vuoto per iniziare a programmare una lezione.</p>
      <div class="school-calendar" aria-label="Calendario settimanale di tutta la scuola">
        <FullCalendar :options="calendarOptions" />
      </div>
      <section v-if="selectedPattern" class="selected-lesson" aria-live="polite">
        <div>
          <p class="eyebrow">LEZIONE SELEZIONATA</p>
          <h4>{{ studentName(selectedPattern.studentId) }} · {{ weekdayName(selectedPattern.weekday) }} {{ selectedPattern.startTime }}–{{ selectedPattern.endTime }}</h4>
          <p class="muted">{{ teacherName(selectedPattern.teacherId) }} · {{ instrumentName(selectedPattern.instrumentId) }} · {{ classroomName(selectedPattern.classroomId) }}</p>
        </div>
        <div class="form-actions">
          <button class="button button-secondary" type="button" @click="editSelectedPattern">Modifica</button>
          <button class="button button-quiet" type="button" @click="startSelectedAbsence">Registra assenza</button>
          <button class="button button-danger-quiet" type="button" @click="removeSelectedPattern">Rimuovi</button>
        </div>
      </section>
    </section>

    <section id="lesson-editor" class="panel">
      <div class="panel-heading">
        <div><p class="eyebrow">{{ editing ? "MODIFICA" : "PROGRAMMAZIONE" }}</p><h3>{{ editing ? "Modifica lezione" : "Aggiungi lezione ricorrente" }}</h3></div>
        <button v-if="editing" class="button button-quiet" type="button" @click="resetForm">Annulla</button>
      </div>
      <form class="form-grid" @submit.prevent="savePattern">
        <label>Giorno
          <select v-model.number="form.weekday" required><option v-for="day in 7" :key="day" :value="day">{{ weekdayName(day) }}</option></select>
        </label>
        <label>Inizio<input v-model="form.startTime" type="time" required /></label>
        <label>Fine<input v-model="form.endTime" type="text" inputmode="numeric" pattern="(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)" placeholder="10:30" required /></label>
        <label>Allievo
          <select v-model="form.studentId" required><option disabled value="">Seleziona</option><option v-for="student in students" :key="student.id" :value="student.id">{{ student.name }}</option></select>
        </label>
        <label>Insegnante
          <select v-model="form.teacherId" required><option disabled value="">Seleziona</option><option v-for="teacher in teachers" :key="teacher.id" :value="teacher.id">{{ teacher.name }}</option></select>
        </label>
        <label>Strumento
          <select v-model="form.instrumentId" required><option disabled value="">Seleziona</option><option v-for="instrument in instruments" :key="instrument.id" :value="instrument.id">{{ instrument.name }}</option></select>
        </label>
        <label>Aula
          <select v-model="form.classroomId" required><option disabled value="">Seleziona</option><option v-for="classroom in classrooms" :key="classroom.id" :value="classroom.id">{{ classroom.name }}</option></select>
        </label>
        <div class="form-actions field-span-2">
          <button class="button button-primary" type="submit" :disabled="busy || settings?.timetableCompleted">{{ busy ? "Salvataggio…" : editing ? "Salva lezione" : "Aggiungi all'orario" }}</button>
          <button v-if="editing" class="button button-quiet" type="button" @click="resetForm">Annulla</button>
        </div>
      </form>
    </section>

    <section class="panel">
      <div class="panel-heading"><div><p class="eyebrow">RICERCA</p><h3>Spazi liberi settimanali</h3></div></div>
      <form class="form-grid" @submit.prevent="searchWeeklyAvailability">
        <label>Allievo<select v-model="availabilityForm.studentId" required><option v-for="student in students" :key="student.id" :value="student.id">{{ student.name }}</option></select></label>
        <label>Insegnante<select v-model="availabilityForm.teacherId" required><option v-for="teacher in teachers" :key="teacher.id" :value="teacher.id">{{ teacher.name }}</option></select></label>
        <label>Strumento<select v-model="availabilityForm.instrumentId" required><option v-for="instrument in instruments" :key="instrument.id" :value="instrument.id">{{ instrument.name }}</option></select></label>
        <label>Durata (minuti)<input v-model.number="availabilityForm.durationMinutes" type="number" min="1" max="720" required /></label>
        <div class="form-actions"><button class="button button-secondary" type="submit">Cerca disponibilità</button></div>
      </form>
      <p v-if="searchError" class="notice notice-info" role="status">{{ searchError }}</p>
      <div v-if="availabilitySlots.length" class="slot-list" aria-label="Spazi disponibili">
        <button v-for="(slot, index) in availabilitySlots" :key="`${slot.weekday}-${slot.classroomId}-${index}`" class="slot-button" type="button" @click="useSlot(slot)">
          <strong>{{ weekdayName(slot.weekday ?? 1) }}</strong>
          <span>{{ slot.earliestStart }} – {{ slot.latestStart }}</span>
          <small>{{ classroomName(slot.classroomId) }}</small>
          <span class="slot-action">Usa spazio</span>
        </button>
      </div>
    </section>

    <section class="panel">
      <div class="panel-heading"><div><p class="eyebrow">CALENDARIO</p><h3>Prossime occorrenze</h3></div></div>
      <form class="form-grid form-grid-narrow" @submit.prevent="loadOccurrences">
        <label>Lezione
          <select v-model="selectedOccurrencePatternId" required><option disabled value="">Seleziona</option><option v-for="pattern in patterns" :key="pattern.id" :value="pattern.id">{{ weekdayName(pattern.weekday) }} · {{ pattern.startTime }} · {{ studentName(pattern.studentId) }}</option></select>
        </label>
        <label>Dal<input v-model="occurrenceRange.startDate" type="date" required /></label>
        <label>Al<input v-model="occurrenceRange.endDate" type="date" required /></label>
        <div class="form-actions"><button class="button button-secondary" type="submit">Mostra date</button></div>
      </form>
      <ul v-if="occurrences.length" class="occurrence-list">
        <li v-for="occurrence in occurrences" :key="occurrence.date"><strong>{{ occurrence.date }}</strong><span>{{ occurrence.startTime }}–{{ occurrence.endTime }}</span></li>
      </ul>
      <p v-else class="muted">Le date tengono conto di vacanze, chiusure e assenze registrate.</p>
    </section>

    <section v-if="absencePattern" class="panel panel-highlight" aria-labelledby="absence-title">
      <div class="panel-heading"><div><p class="eyebrow">ASSENZA</p><h3 id="absence-title">Registra assenza · {{ studentName(absencePattern.studentId) }}</h3></div></div>
      <form class="form-grid form-grid-narrow" @submit.prevent="recordAbsence">
        <label>Data della lezione<input v-model="absenceForm.date" type="date" required /></label>
        <label>Tipo
          <select v-model="absenceForm.kind"><option value="teacher">Assenza dell'insegnante</option><option value="student">Assenza dell'allievo</option></select>
        </label>
        <div class="form-actions field-span-2">
          <button class="button button-primary" type="submit">Registra assenza</button>
          <button class="button button-quiet" type="button" @click="absencePattern = null">Annulla</button>
        </div>
      </form>
    </section>
  </section>
</template>
