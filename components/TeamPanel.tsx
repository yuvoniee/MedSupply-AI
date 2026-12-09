"use client";
import { useCallback, useEffect, useState } from "react";
import { supabase, type Profile } from "@/lib/cloud/client.ts";
import type { OnlineUser } from "@/lib/cloud/useCloudSync.ts";
import type { Facility } from "@/lib/types.ts";

/** Who is online, and (for managers) approving accounts and assigning roles and facilities. */
export default function TeamPanel({
  me,
  online,
  facilities,
  onClose,
}: {
  me: Profile;
  online: OnlineUser[];
  facilities: Facility[];
  onClose: () => void;
}) {
  const [people, setPeople] = useState<Profile[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const isManager = me.role === "manager";
  const fname = (id: string | null) => facilities.find((f) => f.id === id)?.name ?? "—";

  const fetchPeople = () => supabase!.from("profiles").select("*").order("created_at");
  const show = useCallback(({ data, error }: Awaited<ReturnType<typeof fetchPeople>>) => {
    if (error) setErr(error.message);
    else setPeople(data as Profile[]);
  }, []);
  useEffect(() => {
    if (!isManager) return;
    let live = true;
    void supabase!
      .from("profiles")
      .select("*")
      .order("created_at")
      .then((r) => {
        if (live) show(r);
      });
    return () => {
      live = false;
    };
  }, [isManager, show]);

  async function save(p: Profile, patch: Partial<Profile>) {
    if (p.id === me.id && (patch.role === "pharmacist" || patch.approved === false)) {
      setErr("You cannot demote or remove yourself.");
      return;
    }
    const { error } = await supabase!.from("profiles").update(patch).eq("id", p.id);
    if (error) setErr(error.message);
    else {
      setErr(null);
      void fetchPeople().then(show);
    }
  }

  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-slate-900/40 p-4" onClick={onClose}>
      <div
        className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between">
          <h2 className="text-lg font-semibold">Team</h2>
          <button onClick={onClose} aria-label="Close" className="text-2xl leading-none text-slate-400 hover:text-slate-700">
            ×
          </button>
        </div>
        <h3 className="mt-3 text-sm font-semibold text-slate-700">Online now ({online.length})</h3>
        <div className="mt-2 flex flex-wrap gap-2">
          {online.map((u) => (
            <span key={u.key} className="flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-sm text-emerald-800">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              {u.name}
              <span className="text-xs text-emerald-600">{u.role === "manager" ? "manager" : fname(u.facility)}</span>
            </span>
          ))}
        </div>
        {isManager && (
          <>
            <h3 className="mt-5 text-sm font-semibold text-slate-700">Accounts</h3>
            {err && <p className="mt-2 rounded-lg bg-red-50 p-2 text-sm text-red-700">{err}</p>}
            <div className="mt-2 overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Person</th>
                    <th>Role</th>
                    <th>Facility</th>
                    <th className="px-3">Access</th>
                  </tr>
                </thead>
                <tbody>
                  {people.map((p) => (
                    <tr key={p.id} className={`border-t border-slate-100 ${p.approved ? "" : "bg-amber-50"}`}>
                      <td className="px-3 py-2">
                        {p.full_name}
                        <span className="block text-xs text-slate-500">{p.email}</span>
                      </td>
                      <td>
                        <select
                          value={p.role}
                          onChange={(e) => save(p, { role: e.target.value as Profile["role"] })}
                          className="rounded border border-slate-300 px-1 py-0.5"
                        >
                          <option value="pharmacist">Pharmacist</option>
                          <option value="manager">District manager</option>
                        </select>
                      </td>
                      <td>
                        <select
                          value={p.facility_id ?? ""}
                          onChange={(e) => save(p, { facility_id: e.target.value || null })}
                          className="max-w-[180px] rounded border border-slate-300 px-1 py-0.5"
                        >
                          <option value="">—</option>
                          {facilities.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3">
                        {p.approved ? (
                          <button onClick={() => save(p, { approved: false })} className="text-xs text-red-600 hover:underline">
                            Revoke
                          </button>
                        ) : (
                          <button
                            onClick={() => save(p, { approved: true })}
                            className="rounded bg-emerald-600 px-2 py-1 text-xs font-medium text-white"
                          >
                            Approve
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              Pharmacists see and change only their own facility. Managers see the whole network, run simulations and manage accounts. Every
              change is recorded in the audit log.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
