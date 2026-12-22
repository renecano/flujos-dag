import type { Flow } from "../graph/schema";

const DAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const DAY = "(?:domingos?|lunes|martes|mi[ée]rcoles|jueves|viernes|s[áa]bados?)";
const TIME = String.raw`(?:\s+(?:a|como a)\s+las?\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.\s?m\.|p\.\s?m\.|de la mañana|de la tarde|de la noche)?)?`;
const PATTERN = new RegExp(
  String.raw`(?<![\p{L}])(?:(cada hora)|(?:cada|todos los)\s+(${DAY})|(cada día|cada dia|todos los días|todos los dias|diario|diariamente|cada mañana|cada tarde|cada noche|todas las mañanas|todas las tardes|todas las noches)|(entre semana|cada día hábil|de lunes a viernes)|(cada semana|semanalmente)|(cada mes|mensualmente|cada fin de mes))(?![\p{L}])${TIME}`,
  "iu",
);

/** Separa la programación («cada lunes a las 9») del resto de la descripción. */
export function parseSchedule(text: string): { schedule: Flow["schedule"]; rest: string } {
  const match = PATTERN.exec(text);
  if (!match) return { schedule: null, rest: text.trim() };
  const [whole, hourly, day, daily, weekdays, weekly, , rawHour, rawMinute, period] = match;
  const rest = (text.slice(0, match.index) + text.slice(match.index + whole.length)).replace(/^[\s,]+/, "").trim();
  if (hourly) return { schedule: { cron: "0 * * * *", label: "Cada hora" }, rest };

  const minute = rawMinute ? Number(rawMinute) : 0;
  let hour = rawHour ? Number(rawHour) : /tarde/i.test(whole) ? 16 : /noche/i.test(whole) ? 20 : 9;
  if (rawHour && period) {
    const afternoon = /^p|tarde|noche/i.test(period);
    if (afternoon && hour < 12) hour += 12;
    if (!afternoon && hour === 12) hour = 0;
  }
  if (hour > 23 || minute > 59) hour = 9;

  const at = `a las ${hour}:${String(minute).padStart(2, "0")}`;
  const time = `${minute} ${hour}`;
  if (day) {
    const index = DAYS.findIndex((d) => plain(day).startsWith(plain(d)));
    return { schedule: { cron: `${time} * * ${index}`, label: `Cada ${DAYS[index]} ${at}` }, rest };
  }
  if (weekdays) return { schedule: { cron: `${time} * * 1-5`, label: `De lunes a viernes ${at}` }, rest };
  if (weekly) return { schedule: { cron: `${time} * * 1`, label: `Cada lunes ${at}` }, rest };
  if (daily) return { schedule: { cron: `${time} * * *`, label: `Todos los días ${at}` }, rest };
  return { schedule: { cron: `${time} 1 * *`, label: `El día 1 de cada mes ${at}` }, rest };
}
