<script setup lang="ts">
import { computed, ref, watch } from "vue";
import FullCalendar from "@fullcalendar/vue3";
import type { CalendarOptions, EventContentArg } from "@fullcalendar/core";
import itLocale from "@fullcalendar/core/locales/it";
import timeGridPlugin from "@fullcalendar/timegrid";
import { ApiError, apiRequest } from "../services/api";
import type {
  AbsenceRecord,
  Classroom,
  ExceptionalClosure,
  HolidayPeriod,
  Instrument,
  LessonPattern,
  OpeningHours,
  RecoveryLesson,
  SchoolYearSettings,
  Student,
  Teacher,
} from "../types";
import { recurringLessonEvents } from "../utils/calendar-events";
import { formatMinute } from "../utils/time";

interface ArchivedYearSnapshot {
  year: string;
  settings: SchoolYearSettings;
  openingHours: OpeningHours[];
  holidays: HolidayPeriod[];
  closures: ExceptionalClosure[];
  students: Student[];
  teachers: Teacher[];
  instruments: Instrument[];
  classrooms: Classroom[];
  lessonPatterns: LessonPattern[];
  absences: AbsenceRecord[];
  recoveries: RecoveryLesson[];
}

const props = defineProps<{ year: string }>();
const snapshot = ref<ArchivedYearSnapshot | null>(null);
const selectedLesson = ref<LessonPattern | null>(null);
const loading = ref(false);
const error = ref("");

watch(() => props.year, (year, _previous, onCleanup) => {
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  loading.value = true;
  error.value = "";
  snapshot.value = null;
  selectedLesson.value = null;
  void apiRequest<ArchivedYearSnapshot>(`/years/${encodeURIComponent(year)}/view`, {
    signal: controller.signal,
  }).then((result) => {
    snapshot.value = result;
  }).catch((reason: unknown) => {
    if (controller.signal.aborted) return;
    error.value = reason instanceof ApiError ? reason.message : "Impossibile caricare l'archivio.";
  }).finally(() => {
    if (!controller.signal.aborted) loading.value = false;
  });
}, { immediate: true });

const patterns = computed(() => (snapshot.value?.lessonPatterns ?? []).map((pattern) => ({
  ...pattern,
  startTime: formatMinute(pattern.startMinute),
  endTime: formatMinute(pattern.endMinute),
})));

const calendarBounds = computed(() => {
  const hours = snapshot.value?.openingHours ?? [];
  if (hours.length) {
    return {
      start: formatMinute(Math.floor(Math.min(...hours.map((row) => row.openMinute)) / 60) * 60),
      end: formatMinute(Math.ceil(Math.max(...hours.map((row) => row.closeMinute)) / 60) * 60),
    };
  }
  return { start: "08:00", end: "20:00" };
});

function studentName(id: string): string {
  return snapshot.value?.students.find((student) => student.id === id)?.name ?? "Allievo non disponibile";
}

function teacherName(id: string): string {
  return snapshot.value?.teachers.find((teacher) => teacher.id === id)?.name ?? "Insegnante non disponibile";
}

function instrumentName(id: string): string {
  return snapshot.value?.instruments.find((instrument) => instrument.id === id)?.name ?? "Strumento non disponibile";
}

function classroomName(id: string): string {
  return snapshot.value?.classrooms.find((classroom) => classroom.id === id)?.name ?? "Aula non disponibile";
}

function dayName(weekday: number): string {
  return ["Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato", "Domenica"][weekday - 1] ?? "Giorno non disponibile";
}

function absenceKindLabel(kind: AbsenceRecord["kind"]): string {
  return {
    student: "Assenza allievo",
    teacher: "Assenza insegnante",
    "school-closure": "Chiusura scuola",
    "carry-forward": "Riporto annata precedente",
  }[kind];
}

function recoveryStatusLabel(status: RecoveryLesson["status"]): string {
  return {
    scheduled: "Programmato",
    skipped: "Saltato",
    cancelled: "Annullato",
  }[status];
}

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
  plugins: [timeGridPlugin],
  initialView: "timeGridWeek",
  ...(snapshot.value ? { initialDate: snapshot.value.settings.startDate } : {}),
  locale: itLocale,
  firstDay: 1,
  weekends: true,
  allDaySlot: false,
  nowIndicator: false,
  expandRows: true,
  height: "auto",
  slotMinTime: calendarBounds.value.start,
  slotMaxTime: calendarBounds.value.end,
  slotDuration: "00:30:00",
  slotLabelInterval: "01:00",
  eventTimeFormat: { hour: "2-digit", minute: "2-digit", hour12: false },
  dayHeaderFormat: { weekday: "long" },
  headerToolbar: { left: "prev,next today", center: "title", right: "" },
  buttonText: { today: "Inizio anno" },
  businessHours: (snapshot.value?.openingHours ?? []).map((hours) => ({
    daysOfWeek: [hours.weekday % 7],
    startTime: formatMinute(hours.openMinute),
    endTime: formatMinute(hours.closeMinute),
  })),
  events: recurringLessonEvents(patterns.value, studentName, teacherName, instrumentName, classroomName),
  eventContent: renderEventContent,
  eventClick: (argument) => {
    const patternId = argument.event.extendedProps.patternId;
    if (typeof patternId === "string") {
      selectedLesson.value = snapshot.value?.lessonPatterns.find((pattern) => pattern.id === patternId) ?? null;
    }
  },
}));
</script>

<template>
  <section class="page-stack">
    <header class="page-intro">
      <div>
        <p class="eyebrow">DATABASE STORICO</p>
        <h2>Annata scolastica {{ year }}</h2>
        <p class="muted">Consultazione in sola lettura. Le modifiche sono disponibili solo nell'annata attiva.</p>
      </div>
      <span class="status-pill status-cancelled">Sola lettura</span>
    </header>

    <p v-if="error" class="notice notice-error" role="alert">{{ error }}</p>
    <p v-if="loading" class="muted" role="status">Caricamento dell'archivio…</p>

    <template v-if="snapshot">
      <section class="panel">
        <div class="panel-heading">
          <div><p class="eyebrow">ORARIO SETTIMANALE</p><h3>Lezioni ricorrenti</h3></div>
          <span class="count-pill">{{ snapshot.lessonPatterns.length }} lezioni</span>
        </div>
        <p class="calendar-help">Seleziona una lezione per consultarne i dettagli. L'orario non è modificabile.</p>
        <div class="school-calendar archive-calendar">
          <FullCalendar :options="calendarOptions" />
        </div>
        <div v-if="selectedLesson" class="archive-lesson-detail" role="status">
          <strong>{{ studentName(selectedLesson.studentId) }}</strong>
          <span>{{ dayName(selectedLesson.weekday) }} · {{ formatMinute(selectedLesson.startMinute) }}–{{ formatMinute(selectedLesson.endMinute) }}</span>
          <span>{{ teacherName(selectedLesson.teacherId) }} · {{ instrumentName(selectedLesson.instrumentId) }} · {{ classroomName(selectedLesson.classroomId) }}</span>
        </div>
      </section>

      <section class="panel">
        <div class="panel-heading"><div><p class="eyebrow">ANAGRAFICHE STORICHE</p><h3>Risorse dell'annata</h3></div></div>
        <div class="archive-resource-grid">
          <section>
            <h4>Allievi <span>{{ snapshot.students.length }}</span></h4>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Nome</th><th>Strumento</th><th>Minuti residui</th></tr></thead>
                <tbody>
                  <tr v-for="student in snapshot.students" :key="student.id">
                    <td>{{ student.name }}</td><td>{{ instrumentName(student.instrumentId) }}</td><td>{{ student.recoveryMinutes }}</td>
                  </tr>
                  <tr v-if="!snapshot.students.length"><td colspan="3" class="empty-cell">Nessun allievo registrato.</td></tr>
                </tbody>
              </table>
            </div>
          </section>
          <section>
            <h4>Insegnanti <span>{{ snapshot.teachers.length }}</span></h4>
            <div class="archive-name-list">
              <span v-for="teacher in snapshot.teachers" :key="teacher.id">{{ teacher.name }}</span>
              <span v-if="!snapshot.teachers.length" class="muted">Nessun insegnante registrato.</span>
            </div>
          </section>
          <section>
            <h4>Strumenti <span>{{ snapshot.instruments.length }}</span></h4>
            <div class="archive-name-list">
              <span v-for="instrument in snapshot.instruments" :key="instrument.id">{{ instrument.name }}</span>
              <span v-if="!snapshot.instruments.length" class="muted">Nessuno strumento registrato.</span>
            </div>
          </section>
          <section>
            <h4>Aule <span>{{ snapshot.classrooms.length }}</span></h4>
            <div class="archive-name-list">
              <span v-for="classroom in snapshot.classrooms" :key="classroom.id">{{ classroom.name }}</span>
              <span v-if="!snapshot.classrooms.length" class="muted">Nessuna aula registrata.</span>
            </div>
          </section>
        </div>
      </section>

      <section class="panel">
        <div class="panel-heading"><div><p class="eyebrow">CALENDARIO SCOLASTICO</p><h3>Festività e chiusure</h3></div></div>
        <div class="archive-resource-grid">
          <section>
            <h4>Festività <span>{{ snapshot.holidays.length }}</span></h4>
            <div class="archive-name-list">
              <span v-for="holiday in snapshot.holidays" :key="holiday.id">{{ holiday.label }} · {{ holiday.startDate }} – {{ holiday.endDate }}</span>
              <span v-if="!snapshot.holidays.length" class="muted">Nessuna festività registrata.</span>
            </div>
          </section>
          <section>
            <h4>Chiusure straordinarie <span>{{ snapshot.closures.length }}</span></h4>
            <div class="archive-name-list">
              <span v-for="closure in snapshot.closures" :key="closure.id">{{ closure.date }} · {{ closure.label }}</span>
              <span v-if="!snapshot.closures.length" class="muted">Nessuna chiusura registrata.</span>
            </div>
          </section>
        </div>
      </section>

      <section class="panel">
        <div class="panel-heading"><div><p class="eyebrow">STORICO MOVIMENTI</p><h3>Assenze e recuperi</h3></div></div>
        <div class="archive-resource-grid">
          <section>
            <h4>Assenze <span>{{ snapshot.absences.length }}</span></h4>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Data</th><th>Allievo</th><th>Tipo</th><th>Debito</th><th>Stato</th></tr></thead>
                <tbody>
                  <tr v-for="absence in snapshot.absences" :key="absence.id">
                    <td>{{ absence.date }}</td><td>{{ studentName(absence.studentId) }}</td><td>{{ absenceKindLabel(absence.kind) }}</td>
                    <td>{{ absence.debtMinutes }} min</td><td>{{ absence.status === "active" ? "Attiva" : "Stornata" }}</td>
                  </tr>
                  <tr v-if="!snapshot.absences.length"><td colspan="5" class="empty-cell">Nessuna assenza registrata.</td></tr>
                </tbody>
              </table>
            </div>
          </section>
          <section>
            <h4>Recuperi <span>{{ snapshot.recoveries.length }}</span></h4>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Data</th><th>Allievo</th><th>Durata</th><th>Stato</th></tr></thead>
                <tbody>
                  <tr v-for="recovery in snapshot.recoveries" :key="recovery.id">
                    <td>{{ recovery.date }}</td><td>{{ studentName(recovery.studentId) }}</td>
                    <td>{{ recovery.durationMinutes }} min</td><td>{{ recoveryStatusLabel(recovery.status) }}</td>
                  </tr>
                  <tr v-if="!snapshot.recoveries.length"><td colspan="4" class="empty-cell">Nessun recupero registrato.</td></tr>
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </section>
    </template>
  </section>
</template>
