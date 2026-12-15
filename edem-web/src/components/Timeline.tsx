import { REQUEST_STATUS } from "@/lib/domain/status";
import type { HistoryItem } from "@/lib/domain/types";
import { formatDateTime } from "@/lib/format";

import { Card } from "./ui";

const ACTORS: Record<string, string> = {
  system: "System",
  hospital: "Your hospital",
  blood_bank: "Blood bank",
  admin: "Administrator",
};

export function Timeline({ items }: { items: HistoryItem[] }) {
  return (
    <Card>
      <h3 className="mb-3 text-sm font-bold">Timeline</h3>
      <ol className="space-y-3">
        {items.map((item, index) => (
          <li key={`${item.created_at}-${index}`} className="border-l-2 border-gray-200 pl-3 text-sm">
            <p className="font-semibold">
              {item.from_status ? `${REQUEST_STATUS[item.from_status].label} → ` : ""}
              {REQUEST_STATUS[item.to_status].label}
            </p>
            <p className="text-gray-600">
              {formatDateTime(item.created_at)} · {ACTORS[item.actor] ?? item.actor}
            </p>
            {item.note ? <p className="text-gray-600">{item.note}</p> : null}
          </li>
        ))}
        {items.length === 0 ? <li className="text-sm text-gray-500">Nothing yet.</li> : null}
      </ol>
    </Card>
  );
}
