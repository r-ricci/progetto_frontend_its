<script setup lang="ts">
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { ApiError } from "../services/api";
import { useAuthStore } from "../stores/auth";

const auth = useAuthStore();
const router = useRouter();
const username = ref("");
const password = ref("");
const error = ref("");
const notice = ref("");
const pending = ref(false);

onMounted(() => {
  notice.value = sessionStorage.getItem("music-school.logout-warning") ?? "";
  sessionStorage.removeItem("music-school.logout-warning");
});

async function submit(): Promise<void> {
  error.value = "";
  pending.value = true;
  try {
    await auth.login(username.value.trim(), password.value);
    await router.replace("/app/orario");
  } catch (reason) {
    error.value = reason instanceof ApiError
      ? reason.message
      : "Impossibile raggiungere il servizio. Verifica la connessione e riprova.";
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <main class="login-page">
    <section class="login-card" aria-labelledby="login-title">
      <div class="brand-mark" aria-hidden="true">♫</div>
      <p class="eyebrow">Scuola di musica</p>
      <h1 id="login-title">Accesso amministrativo</h1>
      <p class="muted">Accedi all'area di gestione dell'orario.</p>
      <p v-if="notice" class="notice notice-info" role="status">{{ notice }}</p>
      <form class="stack-form" @submit.prevent="submit">
        <label>
          Nome utente
          <input v-model="username" autocomplete="username" required autofocus />
        </label>
        <label>
          Password
          <input v-model="password" type="password" autocomplete="current-password" required />
        </label>
        <p v-if="error" class="notice notice-error" role="alert">{{ error }}</p>
        <button class="button button-primary button-wide" type="submit" :disabled="pending">
          {{ pending ? "Accesso in corso…" : "Accedi" }}
        </button>
      </form>
      <p class="login-footnote">Accesso riservato agli amministratori autorizzati.</p>
    </section>
  </main>
</template>
