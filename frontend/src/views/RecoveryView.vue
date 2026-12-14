<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { apiRequest, ApiError } from "../services/api";
import { useLiveRefresh } from "../composables/use-live-refresh";
import type { AbsenceRecord, AvailabilitySlot, Classroom, LessonPattern, RecoveryLesson, Student, Teacher } from "../types";
import { currentDate, formatMinute, minutesLabel, timeToMinute } from "../utils/time";

const students = ref<Student[]>([]);
const teachers = ref<Teacher[]>([]);
const classrooms = ref<Classroom[]>([]);
const patterns = ref<LessonPattern[]>([]);
const absences = ref<AbsenceRecord[]>([]);
const recoveries = ref<RecoveryLesson[]>([]);
const form = reactive({
  absenceRecordId: "",
  date: currentDate(),
  startTime: "10:00",
  endTime: "10:30",
  teacherId: "",
  classroomId: "",
});
const slots = ref<AvailabilitySlot[]>([]);
const busy = ref(false);
const error = ref("");
const notice = ref("");
const searchMessage = ref("");

const eligibleAbsences = computed(() => absences.value.filter((absence) =>
  absence.status === "active"
  && absence.debtMinutes > 0
));

const selectedAbsence = computed(() => eligibleAbsences.value.find((absence) => absence.id === form.absenceRecordId) ?? null);

function studentName(id: string): string {
  return students.value.find((student) => student.id === id)?.name ?? "Allievo non disponibile";
}

function teacherName(id: string): string {
  return teachers.value.find((teacher) => teacher.id === id)?.name ?? "Insegnante non disponibile";
}

function classroomName(id: string): string {
  return classrooms.value.find((classroom) => classroom.id === id)?.name ?? "Aula non disponibile";
}

function minimumDuration(absence: AbsenceRecord | null): number {
  if (!absence) return 0;
  if (absence.lessonPatternId) {
    const sourcePattern = patterns.value.find((pattern) => pattern.id === absence.lessonPatternId);
    if (sourcePattern) return sourcePattern.endMinute - sourcePattern.startMinute;
  }
  const durations = patterns.value
    .filter((pattern) => pattern.studentId === absence.studentId && pattern.status === "active")
    .map((pattern) => pattern.endMinute - pattern.startMinute);
  return durations.length ? Math.min(...durations) : 0;
}

function fillDefaultDuration(absenceId: string): void {
  form.absenceRecordId = absenceId;
  slots.value = [];
  searchMessage.value = "";
  const absence = eligibleAbsences.value.find((item) => item.id === absenceId);
  const minimum = minimumDuration(absence ?? null);
  if (minimum) {
    const end = timeToMinute(form.startTime) + minimum;
    form.endTime = `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`;
  }
}

async function load(): Promise<void> {
  error.value = "";
  try {
    const [studentRows, teacherRows, classroomRows, patternRows, absenceRows, recoveryRows] = await Promise.all([
      apiRequest<Student[]>("/students"),
      apiRequest<Teacher[]>("/teachers"),
      apiRequest<Classroom[]>("/classrooms"),
      apiRequest<LessonPattern[]>("/lesson-patterns?includeArchived=true"),
      apiRequest<AbsenceRecord[]>("/absences"),
      apiRequest<RecoveryLesson[]>("/recoveries"),
    ]);
    students.value = studentRows;
    teachers.value = teacherRows;
    classrooms.value = classroomRows;
    patterns.value = patternRows;
    absences.value = absenceRows;
    recoveries.value = recoveryRows;
    if (!form.teacherId && teacherRows[0]) form.teacherId = teacherRows[0].id;
    if (!form.classroomId && classroomRows[0]) form.classroomId = classroomRows[0].id;
    if (!form.absenceRecordId && eligibleAbsences.value[0]) fillDefaultDuration(eligibleAbsences.value[0].id);
  } catch (reason) {
    error.value = reason instanceof ApiError ? reason.message : "Impossibile caricare assenze e recuperi.";
  }
}

async function findSlots(): Promise<void> {
  if (!selectedAbsence.value) return;
  slots.value = [];
  searchMessage.value = "";
  error.value = "";
  const student = students.value.find((item) => item.id === selectedAbsence.value?.studentId);
  if (!student) {
    error.value = "L'allievo collegato all'assenza non è disponibile.";
    return;
  }
  const durationMinutes = timeToMinute(form.endTime) - timeToMinute(form.startTime);
  if (durationMinutes <= 0) {
    error.value = "L'orario di fine deve seguire quello di inizio.";
    return;
  }
  try {
    const query = new URLSearchParams({
      date: form.date,
      studentId: student.id,
      teacherId: form.teacherId,
      instrumentId: student.instrumentId,
      durationMinutes: String(durationMinutes),
    });
    const result = await apiRequest<{ slots: AvailabilitySlot[] }>(`/availability?${query}`);
    slots.value = result.slots;
    if (!result.slots.length) searchMessage.value = "Nessuno spazio disponibile per questa data e durata.";
  } catch (reason) {
    error.value = reason instanceof ApiError ? reason.message : "Impossibile cercare gli spazi disponibili.";
  }
}

function useSlot(slot: AvailabilitySlot): void {
  const duration = timeToMinute(form.endTime) - timeToMinute(form.startTime);
  const end = timeToMinute(slot.earliestStart) + duration;
  form.startTime = slot.earliestStart;
  form.endTime = `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`;
  form.classroomId = slot.classroomId;
}

async function scheduleRecovery(): Promise<void> {
  if (!selectedAbsence.value || !window.confirm(`Confermi la programmazione del recupero per ${studentName(selectedAbsence.value.studentId)} il ${form.date}?`)) return;
  busy.value = true;
  error.value = "";
  try {
    await apiRequest<RecoveryLesson>("/recoveries", {
      method: "POST",
      body: {
        absenceRecordId: form.absenceRecordId,
        date: form.date,
        startTime: form.startTime,
        endTime: form.endTime,
        teacherId: form.teacherId,
        classroomId: form.classroomId,
      },
    });
    notice.value = "Recupero programmato e minuti aggiornati.";
    slots.value = [];
    await load();
  } catch (reason) {
    error.value = reason instanceof ApiError ? reason.message : "Impossibile programmare il recupero.";
  } finally {
    busy.value = false;
  }
}

async function changeRecoveryStatus(
  recovery: RecoveryLesson,
  status: "skipped" | "cancelled",
  skippedBy: "student" | "teacher" | null,
): Promise<void> {
  const label = status === "cancelled"
    ? "annullare il recupero"
    : `segnare il recupero come saltato dall'${skippedBy === "student" ? "allievo" : "insegnante"}`;
  if (!window.confirm(`Confermi di ${label}? I minuti accreditati saranno ripristinati.`)) return;
  error.value = "";
  try {
    await apiRequest<RecoveryLesson>(`/recoveries/${recovery.id}`, {
      method: "PATCH",
      body: { status, skippedBy },
      revision: recovery.revision,
    });
    notice.value = "Stato del recupero aggiornato.";
    await load();
  } catch (reason) {
    error.value = reason instanceof ApiError ? reason.message : "Impossibile aggiornare il recupero.";
  }
}

async function deleteRecovery(recovery: RecoveryLesson): Promise<void> {
  if (!window.confirm("Confermi l'eliminazione dello storico del recupero?")) return;
  try {
    await apiRequest<void>(`/recoveries/${recovery.id}`, { method: "DELETE", revision: recovery.revision });
    notice.value = "Storico del recupero eliminato.";
    await load();
  } catch (reason) {
    error.value = reason instanceof ApiError ? reason.message : "Impossibile eliminare lo storico.";
  }
}

async function reverseAbsence(absence: AbsenceRecord): Promise<void> {
  const active = absence.status === "active";
  const message = active
    ? "Confermi l'annullamento dell'assenza? Gli eventuali minuti saranno ricalcolati."
    : "Confermi l'eliminazione definitiva del record di assenza?";
  if (!window.confirm(message)) return;
  try {
    await apiRequest<void>(`/absences/${absence.id}`, { method: "DELETE", revision: absence.revision });
    notice.value = active ? "Assenza annullata." : "Record di assenza eliminato.";
    await load();
  } catch (reason) {
    error.value = reason instanceof ApiError ? reason.message : "Impossibile modificare il record di assenza.";
  }
}

function absenceLabel(kind: AbsenceRecord["kind"]): string {
  return {
    student: "Assenza allievo",
    teacher: "Assenza insegnante",
    "school-closure": "Chiusura scolastica",
    "carry-forward": "Debito riportato",
  }[kind];
}

function recoveryLabel(status: RecoveryLesson["status"]): string {
  return { scheduled: "Programmata", skipped: "Saltata", cancelled: "Annullata" }[status];
}

onMounted(load);
useLiveRefresh(["absences", "recoveries", "students", "lesson-patterns", "closures"], load);
</script>

<template>
  <section class="page-stack">
    <header class="page-intro">
      <div>
        <p class="eyebrow">MINUTI E APPUNTAMENTI</p>
        <h2>Assenze e recuperi</h2>
        <p class="muted">Il saldo dei minuti è aggiornato dal server a ogni operazione.</p>
      </div>
      <span class="count-pill">{{ eligibleAbsences.length }} assenze da recuperare</span>
    </header>

    <p v-if="error" class="notice notice-error" role="alert">{{ error }}</p>
    <p v-if="notice" class="notice notice-success" role="status">{{ notice }}</p>

    <section class="panel">
      <div class="panel-heading"><div><p class="eyebrow">SALDO ALLIEVI</p><h3>Minuti residui</h3></div></div>
      <div class="balance-grid">
        <article v-for="student in students" :key="student.id" class="balance-card">
          <span class="balance-avatar" aria-hidden="true">{{ student.name.slice(0, 1).toUpperCase() }}</span>
          <span><strong>{{ student.name }}</strong><small>Saldo recuperi</small></span>
          <strong class="balance-value" :class="{ 'balance-zero': !student.recoveryMinutes }">{{ minutesLabel(student.recoveryMinutes) }}</strong>
        </article>
        <p v-if="!students.length" class="empty-cell">Nessun allievo presente.</p>
      </div>
    </section>

    <section class="panel">
      <div class="panel-heading"><div><p class="eyebrow">PROGRAMMAZIONE</p><h3>Nuovo recupero</h3></div></div>
      <p class="notice notice-info">Il recupero deve durare almeno quanto la lezione abituale. Il sistema applica il saldo disponibile e verifica orario, aula e conflitti.</p>
      <form class="form-grid" @submit.prevent="findSlots">
        <label class="field-span-2">Assenza di origine
          <select :value="form.absenceRecordId" required @change="fillDefaultDuration(($event.target as HTMLSelectElement).value)">
            <option disabled value="">Seleziona un'assenza con debito residuo</option>
            <option v-for="absence in eligibleAbsences" :key="absence.id" :value="absence.id">
              {{ studentName(absence.studentId) }} · {{ absence.date }} · {{ absenceLabel(absence.kind) }} · {{ minutesLabel(absence.debtMinutes) }} origine
            </option>
          </select>
        </label>
        <label>Data<input v-model="form.date" type="date" required /></label>
        <label>Insegnante<select v-model="form.teacherId" required><option v-for="teacher in teachers" :key="teacher.id" :value="teacher.id">{{ teacher.name }}</option></select></label>
        <label>Inizio<input v-model="form.startTime" type="time" required /></label>
        <label>Fine<input v-model="form.endTime" type="text" inputmode="numeric" pattern="(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)" placeholder="10:30" required /></label>
        <label>Aula<select v-model="form.classroomId" required><option v-for="classroom in classrooms" :key="classroom.id" :value="classroom.id">{{ classroom.name }}</option></select></label>
        <div class="form-actions"><button class="button button-secondary" type="submit" :disabled="!selectedAbsence">Cerca spazi liberi</button></div>
      </form>
      <p v-if="selectedAbsence" class="muted">
        Debito registrato: {{ minutesLabel(selectedAbsence.debtMinutes) }} · durata minima:
        {{ minimumDuration(selectedAbsence) ? minutesLabel(minimumDuration(selectedAbsence)) : "non determinabile" }}.
      </p>
      <p v-if="searchMessage" class="notice notice-info" role="status">{{ searchMessage }}</p>
      <div v-if="slots.length" class="slot-list" aria-label="Spazi disponibili">
        <button v-for="(slot, index) in slots" :key="`${slot.classroomId}-${index}`" class="slot-button" type="button" @click="useSlot(slot)">
          <strong>{{ slot.earliestStart }} – {{ slot.latestStart }}</strong>
          <small>{{ classroomName(slot.classroomId) }}</small>
          <span class="slot-action">Seleziona</span>
        </button>
      </div>
      <div class="form-actions schedule-action">
        <button class="button button-primary" type="button" :disabled="busy || !selectedAbsence" @click="scheduleRecovery">
          {{ busy ? "Programmazione…" : "Programma recupero" }}
        </button>
      </div>
    </section>

    <section class="panel">
      <div class="panel-heading"><div><p class="eyebrow">RECUPERI</p><h3>Lezioni programmate e storico</h3></div></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Allievo</th><th>Data</th><th>Orario</th><th>Insegnante / aula</th><th>Accreditati</th><th>Stato</th><th><span class="sr-only">Azioni</span></th></tr></thead>
          <tbody>
            <tr v-for="recovery in recoveries" :key="recovery.id">
              <td><strong>{{ studentName(recovery.studentId) }}</strong></td>
              <td>{{ recovery.date }}</td>
              <td>{{ formatMinute(recovery.startMinute) }}–{{ formatMinute(recovery.endMinute) }}</td>
              <td>{{ teacherName(recovery.teacherId) }} · {{ classroomName(recovery.classroomId) }}</td>
              <td>{{ recovery.creditedMinutes }} min</td>
              <td><span class="status-pill" :class="`status-${recovery.status}`">{{ recoveryLabel(recovery.status) }}</span></td>
              <td class="table-actions">
                <template v-if="recovery.status === 'scheduled'">
                  <button class="button button-quiet" type="button" @click="changeRecoveryStatus(recovery, 'skipped', 'student')">Saltata dall'allievo</button>
                  <button class="button button-quiet" type="button" @click="changeRecoveryStatus(recovery, 'skipped', 'teacher')">Saltata dall'insegnante</button>
                  <button class="button button-danger-quiet" type="button" @click="changeRecoveryStatus(recovery, 'cancelled', null)">Annulla</button>
                </template>
                <button v-else class="button button-danger-quiet" type="button" @click="deleteRecovery(recovery)">Elimina storico</button>
              </td>
            </tr>
            <tr v-if="!recoveries.length"><td colspan="7" class="empty-cell">Nessun recupero registrato.</td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <div class="panel-heading"><div><p class="eyebrow">ASSENZE</p><h3>Registro assenze e debiti</h3></div></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Allievo</th><th>Data</th><th>Tipo</th><th>Debito origine</th><th>Stato</th><th><span class="sr-only">Azioni</span></th></tr></thead>
          <tbody>
            <tr v-for="absence in absences" :key="absence.id">
              <td><strong>{{ studentName(absence.studentId) }}</strong></td>
              <td>{{ absence.date }}</td>
              <td>{{ absenceLabel(absence.kind) }}</td>
              <td>{{ absence.debtMinutes }} min</td>
              <td><span class="status-pill" :class="absence.status === 'active' ? 'status-scheduled' : 'status-cancelled'">{{ absence.status === 'active' ? "Attiva" : "Annullata" }}</span></td>
              <td><button class="button button-danger-quiet" type="button" @click="reverseAbsence(absence)">{{ absence.status === "active" ? "Annulla assenza" : "Elimina record" }}</button></td>
            </tr>
            <tr v-if="!absences.length"><td colspan="6" class="empty-cell">Nessuna assenza registrata.</td></tr>
          </tbody>
        </table>
      </div>
    </section>
  </section>
</template>
