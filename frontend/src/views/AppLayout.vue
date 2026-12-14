<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { RouterLink, RouterView, useRoute, useRouter } from "vue-router";
import ArchivedYearView from "./ArchivedYearView.vue";
import { apiRequest, ApiError } from "../services/api";
import { useAuthStore } from "../stores/auth";
import { useRealtimeStore } from "../stores/realtime";
import type { YearRegistry } from "../types";

const auth = useAuthStore();
const realtime = useRealtimeStore();
const route = useRoute();
const router = useRouter();
const activeYear = ref("");
const years = ref<YearRegistry[]>([]);
const selectedYear = ref("");
const error = ref("");
const downloadError = ref("");
const logoutError = ref("");
const viewingArchive = computed(() => Boolean(selectedYear.value && selectedYear.value !== activeYear.value));
const onChange = (event: Event) => {
  if ((event as CustomEvent<{ resource?: string }>).detail.resource === "academic-years") {
    void loadActiveYear();
  }
};

const navigation = [
  { to: "/app/orario", label: "Orario", icon: "▦" },
  { to: "/app/anagrafiche", label: "Anagrafiche", icon: "♙" },
  { to: "/app/calendario", label: "Calendario", icon: "▣" },
  { to: "/app/recuperi", label: "Assenze e recuperi", icon: "↻" },
  { to: "/app/annate", label: "Cambio annata", icon: "◷" },
];

async function loadActiveYear(): Promise<void> {
  try {
    const previousActiveYear = activeYear.value;
    years.value = await apiRequest<YearRegistry[]>("/years");
    activeYear.value = years.value.find((year) => year.status === "active")?.year ?? "";
    if (
      !selectedYear.value
      || !years.value.some((year) => year.year === selectedYear.value)
      || selectedYear.value === previousActiveYear
    ) {
      selectedYear.value = activeYear.value || years.value[0]?.year || "";
    }
    error.value = "";
  } catch {
    activeYear.value = "";
    years.value = [];
    selectedYear.value = "";
    error.value = "Annata non disponibile";
  }
}

async function downloadSelectedYear(): Promise<void> {
  if (!selectedYear.value) return;
  downloadError.value = "";
  try {
    const year = selectedYear.value;
    const blob = await apiRequest<Blob>(`/years/${encodeURIComponent(year)}/database`, { responseType: "blob" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `academic-year-${year}.sqlite`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (reason) {
    downloadError.value = reason instanceof ApiError ? reason.message : "Impossibile scaricare il database.";
  }
}

watch(() => auth.authenticated, (authenticated) => {
  if (authenticated) {
    realtime.start();
    void loadActiveYear();
  } else {
    realtime.stop();
    activeYear.value = "";
    years.value = [];
    selectedYear.value = "";
    if (route.path.startsWith("/app")) void router.replace("/login");
  }
}, { immediate: true });

watch(() => realtime.state, (state, previous) => {
  if (state === "connected" && previous !== "connected") {
    window.dispatchEvent(new Event("app:resync"));
  }
});

onMounted(() => {
  window.addEventListener("app:changed", onChange);
});

onUnmounted(() => window.removeEventListener("app:changed", onChange));

async function signOut(): Promise<void> {
  logoutError.value = "";
  try {
    await auth.logout();
  } catch {
    logoutError.value = "Sessione chiusa sul dispositivo. La revoca sul server non è stata confermata.";
    sessionStorage.setItem("music-school.logout-warning", logoutError.value);
  } finally {
    await router.replace("/login");
  }
}

function reloadPage(): void {
  window.location.reload();
}
</script>

<template>
  <div class="app-shell">
    <aside class="sidebar">
      <RouterLink class="brand" to="/app/orario" aria-label="Vai all'orario">
        <span class="brand-mark">♫</span>
        <span><strong>Orario</strong><small>Scuola di musica</small></span>
      </RouterLink>
      <p class="nav-caption">GESTIONE</p>
      <nav v-if="!viewingArchive" aria-label="Navigazione principale" class="main-nav">
        <RouterLink
          v-for="item in navigation"
          :key="item.to"
          :to="item.to"
          :class="{ 'nav-link-active': route.path === item.to }"
          class="nav-link"
        >
          <span class="nav-icon" aria-hidden="true">{{ item.icon }}</span>
          {{ item.label }}
        </RouterLink>
      </nav>
      <div v-else class="archive-sidebar-state" role="status">
        <span class="nav-icon" aria-hidden="true">◷</span>
        <span>Consultazione archivio</span>
      </div>
      <div class="sidebar-bottom">
        <span class="connection-dot" :class="`connection-${realtime.state}`" aria-hidden="true"></span>
        <div>
          <strong>
            {{ realtime.state === "connected" ? "Aggiornamenti attivi" : realtime.state === "connecting" ? "Ripristino connessione" : "Connessione assente" }}
          </strong>
          <small>{{ viewingArchive ? `Archivio ${selectedYear}` : activeYear || error || "Nessuna annata attiva" }}</small>
        </div>
      </div>
    </aside>
    <div class="app-main">
      <header class="topbar">
        <div>
          <p class="eyebrow">{{ viewingArchive ? "CONSULTAZIONE IN SOLA LETTURA" : activeYear ? `Anno scolastico ${activeYear}` : "Area amministrativa" }}</p>
          <h1>{{ viewingArchive ? `Archivio ${selectedYear}` : String(route.meta.title ?? "Gestione") }}</h1>
        </div>
        <div class="topbar-actions">
          <label v-if="years.length" class="year-switcher">
            <span>Annata</span>
            <select v-model="selectedYear" aria-label="Seleziona annata scolastica">
              <option v-for="year in years" :key="year.year" :value="year.year">
                {{ year.year }}{{ year.status === "active" ? " · attiva" : " · archivio" }}
              </option>
            </select>
          </label>
          <button v-if="selectedYear" class="button button-quiet" type="button" @click="downloadSelectedYear">
            Scarica database
          </button>
          <div class="account-menu">
            <span class="account-avatar" aria-hidden="true">{{ auth.account?.username.slice(0, 1).toUpperCase() ?? "A" }}</span>
            <span class="account-name">{{ auth.account?.username ?? "Amministratore" }}</span>
            <button class="button button-quiet" type="button" @click="signOut">Esci</button>
          </div>
        </div>
      </header>
      <main class="page-content">
        <p v-if="logoutError" class="notice notice-error" role="alert">{{ logoutError }}</p>
        <p v-if="downloadError" class="notice notice-error" role="alert">{{ downloadError }}</p>
        <p v-if="!viewingArchive && realtime.state !== 'connected'" class="notice notice-info connection-notice" role="status">
          Aggiornamenti in tempo reale non disponibili. Potresti non vedere subito le modifiche degli altri amministratori.
          <button class="button button-quiet" type="button" @click="reloadPage">Ricarica i dati</button>
        </p>
        <ArchivedYearView v-if="viewingArchive" :key="selectedYear" :year="selectedYear" />
        <RouterView v-else />
      </main>
      <footer class="app-footer">Gestione interna della scuola di musica</footer>
    </div>
  </div>
</template>
