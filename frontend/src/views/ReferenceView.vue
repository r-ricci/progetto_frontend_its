<script setup lang="ts">
import { computed, onMounted, reactive, ref } from "vue";
import { apiRequest, ApiError } from "../services/api";
import { useLiveRefresh } from "../composables/use-live-refresh";
import type { Classroom, Instrument, Student, Teacher, VersionedRecord } from "../types";

type ResourceKey = "students" | "teachers" | "instruments" | "classrooms";
type RecordValue = Student | Teacher | Instrument | Classroom;

const tabs: { key: ResourceKey; label: string }[] = [
  { key: "students", label: "Allievi" },
  { key: "teachers", label: "Insegnanti" },
  { key: "instruments", label: "Strumenti" },
  { key: "classrooms", label: "Aule" },
];
const selected = ref<ResourceKey>("students");
const records = ref<RecordValue[]>([]);
const instruments = ref<Instrument[]>([]);
const busy = ref(false);
const error = ref("");
const notice = ref("");
const editing = ref<RecordValue | null>(null);
const form = reactive({
  name: "",
  phone: "",
  email: "",
  instrumentId: "",
  noisy: false,
  needsPiano: false,
  isInsulated: false,
  hasPiano: false,
});

const title = computed(() => tabs.find((tab) => tab.key === selected.value)?.label ?? "Anagrafiche");
const singularTitle = computed(() => ({
  students: "allievo",
  teachers: "insegnante",
  instruments: "strumento",
  classrooms: "aula",
}[selected.value]));

function resetForm(): void {
  editing.value = null;
  Object.assign(form, {
    name: "",
    phone: "",
    email: "",
    instrumentId: instruments.value[0]?.id ?? "",
    noisy: false,
    needsPiano: false,
    isInsulated: false,
    hasPiano: false,
  });
}

function setTab(tab: ResourceKey): void {
  selected.value = tab;
  resetForm();
  void load();
}

function resourcePath(): string {
  return `/${selected.value}`;
}

async function load(): Promise<void> {
  error.value = "";
  try {
    const [data, instrumentRows] = await Promise.all([
      apiRequest<RecordValue[]>(resourcePath()),
      selected.value === "students" ? apiRequest<Instrument[]>("/instruments") : Promise.resolve(instruments.value),
    ]);
    records.value = data;
    if (selected.value === "students") {
      instruments.value = instrumentRows as Instrument[];
      if (!form.instrumentId) form.instrumentId = instruments.value[0]?.id ?? "";
    }
  } catch (reason) {
    error.value = reason instanceof ApiError ? reason.message : "Impossibile caricare le anagrafiche.";
  }
}

function edit(item: RecordValue): void {
  editing.value = item;
  form.name = item.name;
  if ("phone" in item) {
    form.phone = item.phone ?? "";
    form.email = item.email ?? "";
  }
  if ("instrumentId" in item) form.instrumentId = item.instrumentId;
  if ("noisy" in item) {
    form.noisy = item.noisy;
    form.needsPiano = item.needsPiano;
  }
  if ("isInsulated" in item) {
    form.isInsulated = item.isInsulated;
    form.hasPiano = item.hasPiano;
  }
  notice.value = "";
}

function payloadForTab(): Record<string, unknown> {
  const payload: Record<string, unknown> = { name: form.name.trim() };
  if (selected.value === "students") {
    Object.assign(payload, {
      phone: form.phone.trim() || null,
      email: form.email.trim() || null,
      instrumentId: form.instrumentId,
    });
  } else if (selected.value === "teachers") {
    Object.assign(payload, {
      phone: form.phone.trim() || null,
      email: form.email.trim() || null,
    });
  } else if (selected.value === "instruments") {
    Object.assign(payload, { noisy: form.noisy, needsPiano: form.needsPiano });
  } else {
    Object.assign(payload, { isInsulated: form.isInsulated, hasPiano: form.hasPiano });
  }
  return payload;
}

async function save(): Promise<void> {
  notice.value = "";
  if (!window.confirm(editing.value ? "Confermi il salvataggio delle modifiche?" : "Confermi l'inserimento del nuovo elemento?")) return;
  busy.value = true;
  error.value = "";
  try {
    const body = payloadForTab();
    if (editing.value) {
      await apiRequest<RecordValue>(`${resourcePath()}/${editing.value.id}`, {
        method: "PUT",
        body,
        revision: editing.value.revision,
      });
      notice.value = "Modifiche salvate.";
    } else {
      await apiRequest<RecordValue>(resourcePath(), { method: "POST", body });
      notice.value = "Elemento aggiunto.";
    }
    resetForm();
    await load();
  } catch (reason) {
    error.value = reason instanceof ApiError ? reason.message : "Impossibile salvare. Riprova.";
  } finally {
    busy.value = false;
  }
}

async function remove(item: RecordValue): Promise<void> {
  if (!window.confirm(`Confermi l'eliminazione di «${item.name}»?`)) return;
  error.value = "";
  notice.value = "";
  try {
    await apiRequest<void>(`${resourcePath()}/${item.id}`, {
      method: "DELETE",
      revision: item.revision,
    });
    if (editing.value?.id === item.id) resetForm();
    notice.value = "Elemento eliminato.";
    await load();
  } catch (reason) {
    error.value = reason instanceof ApiError ? reason.message : "Impossibile eliminare l'elemento.";
  }
}

function instrumentName(id: string): string {
  return instruments.value.find((instrument) => instrument.id === id)?.name ?? "Strumento non disponibile";
}

onMounted(load);
useLiveRefresh(["students", "teachers", "instruments", "classrooms"], load);
</script>

<template>
  <section class="page-stack">
    <header class="page-intro">
      <div>
        <p class="eyebrow">DATI DELLA SCUOLA</p>
        <h2>Gestisci le anagrafiche</h2>
        <p class="muted">Dati condivisi per lezioni, assegnazioni e ricerche di disponibilità.</p>
      </div>
      <span class="count-pill">{{ records.length }} elementi</span>
    </header>

    <nav class="tabs" aria-label="Categorie anagrafiche">
      <button
        v-for="tab in tabs"
        :key="tab.key"
        type="button"
        class="tab-button"
        :aria-pressed="selected === tab.key"
        @click="setTab(tab.key)"
      >
        {{ tab.label }}
      </button>
    </nav>

    <p v-if="error" class="notice notice-error" role="alert">{{ error }}</p>
    <p v-if="notice" class="notice notice-success" role="status">{{ notice }}</p>

    <section class="panel">
      <div class="panel-heading">
        <div>
          <p class="eyebrow">ELENCO</p>
          <h3>{{ title }}</h3>
        </div>
        <button class="button button-primary" type="button" @click="resetForm">Aggiungi</button>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Nome</th>
              <th v-if="selected === 'students'">Strumento</th>
              <th v-if="selected === 'students' || selected === 'teachers'">Contatti</th>
              <th v-if="selected === 'students'">Minuti da recuperare</th>
              <th v-if="selected === 'instruments'">Requisiti</th>
              <th v-if="selected === 'classrooms'">Dotazioni</th>
              <th><span class="sr-only">Azioni</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in records" :key="item.id">
              <td><strong>{{ item.name }}</strong></td>
              <td v-if="selected === 'students'">{{ instrumentName((item as Student).instrumentId) }}</td>
              <td v-if="selected === 'students' || selected === 'teachers'">
                <span class="table-secondary">{{ (item as Student | Teacher).email || "—" }}</span>
                <span v-if="(item as Student | Teacher).phone" class="table-secondary">{{ (item as Student | Teacher).phone }}</span>
              </td>
              <td v-if="selected === 'students'">{{ (item as Student).recoveryMinutes }} min</td>
              <td v-if="selected === 'instruments'">
                <span v-if="(item as Instrument).noisy" class="tag">Rumoroso</span>
                <span v-if="(item as Instrument).needsPiano" class="tag">Richiede pianoforte</span>
                <span v-if="!(item as Instrument).noisy && !(item as Instrument).needsPiano" class="table-secondary">Nessun requisito</span>
              </td>
              <td v-if="selected === 'classrooms'">
                <span v-if="(item as Classroom).isInsulated" class="tag">Insonorizzata</span>
                <span v-if="(item as Classroom).hasPiano" class="tag">Pianoforte</span>
                <span v-if="!(item as Classroom).isInsulated && !(item as Classroom).hasPiano" class="table-secondary">Standard</span>
              </td>
              <td class="table-actions">
                <button class="button button-quiet" type="button" :aria-label="`Modifica ${item.name}`" @click="edit(item)">Modifica</button>
                <button class="button button-danger-quiet" type="button" :aria-label="`Elimina ${item.name}`" @click="remove(item)">Elimina</button>
              </td>
            </tr>
            <tr v-if="records.length === 0">
              <td :colspan="5" class="empty-cell">Nessun elemento in questa categoria.</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="panel editor-panel" aria-labelledby="editor-title">
      <div class="panel-heading">
        <div>
          <p class="eyebrow">{{ editing ? "MODIFICA" : "NUOVO ELEMENTO" }}</p>
          <h3 id="editor-title">{{ editing ? `Modifica ${editing.name}` : `Aggiungi ${singularTitle}` }}</h3>
        </div>
        <button v-if="editing" class="button button-quiet" type="button" @click="resetForm">Annulla</button>
      </div>
      <form class="form-grid" @submit.prevent="save">
        <label class="field-span-2">
          Nome
          <input v-model="form.name" maxlength="160" required />
        </label>
        <template v-if="selected === 'students' || selected === 'teachers'">
          <label>
            Telefono
            <input v-model="form.phone" maxlength="160" autocomplete="tel" />
          </label>
          <label>
            Email
            <input v-model="form.email" type="email" maxlength="254" autocomplete="email" />
          </label>
        </template>
        <label v-if="selected === 'students'" class="field-span-2">
          Strumento principale
          <select v-model="form.instrumentId" required>
            <option disabled value="">Seleziona uno strumento</option>
            <option v-for="instrument in instruments" :key="instrument.id" :value="instrument.id">{{ instrument.name }}</option>
          </select>
        </label>
        <template v-if="selected === 'instruments'">
          <label class="check-row"><input v-model="form.noisy" type="checkbox" /> Strumento rumoroso</label>
          <label class="check-row"><input v-model="form.needsPiano" type="checkbox" /> Richiede un pianoforte</label>
        </template>
        <template v-if="selected === 'classrooms'">
          <label class="check-row"><input v-model="form.isInsulated" type="checkbox" /> Aula insonorizzata</label>
          <label class="check-row"><input v-model="form.hasPiano" type="checkbox" /> Pianoforte presente</label>
        </template>
        <div class="field-span-2 form-actions">
          <button class="button button-primary" type="submit" :disabled="busy || (selected === 'students' && !instruments.length)">
            {{ busy ? "Salvataggio…" : editing ? "Salva modifiche" : "Aggiungi elemento" }}
          </button>
        </div>
      </form>
    </section>
  </section>
</template>
