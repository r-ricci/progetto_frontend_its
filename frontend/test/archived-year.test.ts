import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import ArchivedYearView from "../src/views/ArchivedYearView.vue";
import { apiRequest } from "../src/services/api";

vi.mock("../src/services/api", () => ({
  ApiError: class ApiError extends Error {},
  apiRequest: vi.fn(),
}));

afterEach(() => vi.clearAllMocks());

it("loads an archived year and renders its data without mutation controls", async () => {
  const snapshot = {
    year: "2026-2027",
    settings: {
      id: 1,
      startDate: "2026-09-01",
      endDate: "2027-06-30",
      timetableCompleted: true,
      timetableQuickEdit: false,
      revision: 1,
    },
    openingHours: [],
    holidays: [],
    closures: [],
    students: [],
    teachers: [],
    instruments: [],
    classrooms: [],
    lessonPatterns: [],
    absences: [],
    recoveries: [],
  };
  vi.mocked(apiRequest).mockImplementation(async () => snapshot as never);

  const wrapper = mount(ArchivedYearView, {
    props: { year: "2026-2027" },
    global: { stubs: { FullCalendar: true } },
  });
  await flushPromises();

  expect(apiRequest).toHaveBeenCalledWith("/years/2026-2027/view", expect.objectContaining({ signal: expect.any(AbortSignal) }));
  expect(wrapper.text()).toContain("Consultazione in sola lettura");
  expect(wrapper.text()).toContain("Lezioni ricorrenti");
  expect(wrapper.find("form").exists()).toBe(false);
  expect(wrapper.findAll("button").map((button) => button.text()).join(" ")).not.toMatch(/salva|modifica|elimina|aggiungi/i);
  wrapper.unmount();
});
