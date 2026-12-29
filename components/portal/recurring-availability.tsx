import { and, asc, eq, gte } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { availabilityExceptions, weeklyAvailability } from "@/lib/db/operations";
import { WeeklyScheduleEditor, ExceptionEditor } from "./schedule-editor";
import { OperationForm } from "./form";
import { Panel } from "./shared";

export async function RecurringAvailability({ employeeId, today, zone, admin = false }: {
  employeeId: string; today: string; zone: string; admin?: boolean;
}) {
  const db = getDb();
  const [rules, exceptions] = await Promise.all([
    db.select().from(weeklyAvailability).where(eq(weeklyAvailability.employeeId, employeeId)).orderBy(asc(weeklyAvailability.weekday)),
    db.select().from(availabilityExceptions).where(and(eq(availabilityExceptions.employeeId, employeeId), gte(availabilityExceptions.endsOn, today)))
      .orderBy(asc(availabilityExceptions.startsOn)),
  ]);
  const target = admin ? employeeId : undefined;
  return <div className="grid gap-4 xl:grid-cols-2" id="recurring-availability">
    <Panel title="Weekly schedule">
      <p className="mb-4 text-sm text-muted">Choose the days you usually work. Hours repeat in {zone.replaceAll("_", " ")}; earlier or equal end times mean the next day.</p>
      <details className="rounded-xl border border-edge p-3">
        <summary className="cursor-pointer font-semibold">Edit weekly schedule · {rules.length} {rules.length === 1 ? "day" : "days"}</summary>
        <div className="mt-4"><WeeklyScheduleEditor key={employeeId + JSON.stringify(rules)} rules={rules} employeeId={target} /></div>
      </details>
    </Panel>
    <Panel title="Availability exceptions">
      <p className="mb-4 text-sm text-muted">Add days off, vacations or different hours. For individual days, select a date in the calendar. Saved daily hours override this recurring schedule and exceptions.</p>
      <details className="rounded-xl border border-edge p-3">
        <summary className="cursor-pointer font-semibold">Add an exception</summary>
        <div className="mt-4"><ExceptionEditor key={employeeId} today={today} employeeId={target} /></div>
      </details>
      {!exceptions.length && <p className="mt-4 text-sm text-muted">No upcoming exceptions.</p>}
      <div className="mt-3 grid gap-2">
        {exceptions.map((exception) => <details key={exception.id} className="rounded-lg border border-edge p-3">
          <summary className="cursor-pointer text-sm font-medium">
            {exception.kind === "unavailable" ? "Day off / vacation" : "Modified hours"} · {exception.startsOn}{exception.endsOn !== exception.startsOn ? " – " + exception.endsOn : ""}
          </summary>
          <div className="mt-3 grid gap-3">
            <ExceptionEditor key={JSON.stringify(exception)} today={today} employeeId={target} exception={exception} />
            <OperationForm operation="remove-availability-exception" label="Remove exception">
              {target && <input type="hidden" name="employeeId" value={target} />}
              <input type="hidden" name="id" value={exception.id} />
            </OperationForm>
          </div>
        </details>)}
      </div>
    </Panel>
  </div>;
}
