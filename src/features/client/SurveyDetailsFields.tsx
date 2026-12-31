import { ClipboardList } from "lucide-react";
import { SURVEY_REQUEST_FIELDS } from "../../../api/_lib/survey-request.js";

export type SurveyDetails = Record<string, string | string[]>;

type Field = { key: string; group: string; label: string; type: string; options?: string[]; placeholder?: string };

const fields = SURVEY_REQUEST_FIELDS as Field[];
const groups = [...new Set(fields.map((field) => field.group))];
const inputClass = "mt-1 w-full rounded border border-white/10 bg-white/5 px-3 py-3 text-sm text-white";

/** Survey questions on the job request form. All optional; the list lives in api/_lib/survey-request.js. */
export function SurveyDetailsFields({
  value,
  onChange,
}: {
  value: SurveyDetails;
  onChange: (next: SurveyDetails) => void;
}) {
  const set = (key: string, answer: string | string[]) => onChange({ ...value, [key]: answer });
  return (
    <section className="glass-card p-6 md:p-8">
      <h2 className="flex items-center gap-2 text-xl font-bold text-white">
        <ClipboardList className="h-5 w-5 text-tech-green" /> Survey details
      </h2>
      <p className="mt-2 text-xs text-slate-400">
        These help us send a flat price and dates without extra back and forth. Leave
        blank anything that doesn't apply, and attach floor plans at the bottom of the form.
      </p>
      {groups.map((group) => (
        <fieldset key={group} className="mt-6">
          <legend className="text-xs font-bold text-tech-green">{group}</legend>
          <div className="mt-2 grid gap-4 md:grid-cols-2">
            {fields.filter((field) => field.group === group).map((field) => {
              const answer = value[field.key];
              if (field.type === "multi") {
                const chosen = Array.isArray(answer) ? answer : [];
                return (
                  <div key={field.key} role="group" aria-label={field.label} className="text-xs font-semibold text-slate-300 md:col-span-2">
                    {field.label}
                    <div className="mt-2 flex flex-wrap gap-x-5 gap-y-3">
                      {field.options?.map((option) => (
                        <label key={option} className="flex items-center gap-2 text-sm font-normal">
                          <input
                            type="checkbox"
                            checked={chosen.includes(option)}
                            onChange={(event) =>
                              set(field.key, event.target.checked ? [...chosen, option] : chosen.filter((item) => item !== option))
                            }
                            className="accent-green-500"
                          />
                          {option}
                        </label>
                      ))}
                    </div>
                  </div>
                );
              }
              const current = typeof answer === "string" ? answer : "";
              return (
                <label key={field.key} className="text-xs font-semibold text-slate-300">
                  {field.label}
                  {field.type === "select" ? (
                    <select
                      value={current}
                      onChange={(event) => set(field.key, event.target.value)}
                      className={inputClass.replace("bg-white/5", "bg-slate-950")}
                    >
                      <option value="">Choose one</option>
                      {field.options?.map((option) => (
                        <option key={option} value={option}>{option}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type={field.type === "date" ? "date" : "text"}
                      maxLength={field.type === "date" ? undefined : 500}
                      value={current}
                      placeholder={field.placeholder}
                      onChange={(event) => set(field.key, event.target.value)}
                      className={inputClass}
                    />
                  )}
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
    </section>
  );
}
