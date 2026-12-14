import { createRouter, createWebHistory } from "vue-router";
import { pinia } from "./main";
import { useAuthStore } from "./stores/auth";
import AppLayout from "./views/AppLayout.vue";
import LoginView from "./views/LoginView.vue";
import TimetableView from "./views/TimetableView.vue";
import ReferenceView from "./views/ReferenceView.vue";
import CalendarView from "./views/CalendarView.vue";
import RecoveryView from "./views/RecoveryView.vue";
import RolloverView from "./views/RolloverView.vue";

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", redirect: "/app/orario" },
    { path: "/login", component: LoginView, meta: { public: true } },
    {
      path: "/app",
      component: AppLayout,
      meta: { requiresAuth: true },
      children: [
        { path: "", redirect: "/app/orario" },
        { path: "orario", component: TimetableView, meta: { title: "Orario" } },
        { path: "anagrafiche", component: ReferenceView, meta: { title: "Anagrafiche" } },
        { path: "calendario", component: CalendarView, meta: { title: "Calendario" } },
        { path: "recuperi", component: RecoveryView, meta: { title: "Assenze e recuperi" } },
        { path: "annate", component: RolloverView, meta: { title: "Cambio annata" } },
      ],
    },
    { path: "/:pathMatch(.*)*", redirect: "/app/orario" },
  ],
});

router.beforeEach(async (to) => {
  const auth = useAuthStore(pinia);
  await auth.initialize();
  if (to.meta.requiresAuth && !auth.authenticated) return "/login";
  if (to.path === "/login" && auth.authenticated) return "/app/orario";
  return true;
});
