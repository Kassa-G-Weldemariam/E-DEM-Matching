"use client";

import { availableMatchActions, groupMatches, MATCH_STATUS, type MatchAction } from "@/lib/domain/status";
import type { MatchesResponse, MatchItem, RequestStatus } from "@/lib/domain/types";
import { formatClock, formatDistance, phoneHref } from "@/lib/format";

import { Badge, Button, Card } from "./ui";

type Props = {
  data: MatchesResponse;
  requestStatus: RequestStatus;
  busy: boolean;
  busyMatchId: string | null;
  onAction: (action: MatchAction, match: MatchItem) => void;
};

function Rows({
  items,
  requestStatus,
  busy,
  busyMatchId,
  onAction,
}: Omit<Props, "data"> & { items: MatchItem[] }) {
  return (
    <>
      {items.map((match) => {
        const actions = availableMatchActions(match.status, requestStatus);
        const info = MATCH_STATUS[match.status];
        const when = match.donated_at ?? match.arrived_at ?? match.responded_at;
        return (
          <tr key={match.match_id} className="border-b border-gray-100 last:border-0">
            <td className="px-4 py-3">
              {match.donor ? (
                <>
                  <p className="font-semibold">{match.donor.full_name}</p>
                  {match.donor.phone ? (
                    <a href={phoneHref(match.donor.phone)} className="text-red-700 hover:underline">
                      {match.donor.phone}
                    </a>
                  ) : null}
                </>
              ) : (
                <span className="text-gray-500">Details appear once a donor accepts</span>
              )}
            </td>
            <td className="px-4 py-3">{match.donor?.blood_type ?? "—"}</td>
            <td className="px-4 py-3">{formatDistance(match.distance_km)}</td>
            <td className="px-4 py-3">
              <Badge tone={info.tone}>{info.label}</Badge>
              {when ? <span className="block text-xs text-gray-500">at {formatClock(when)}</span> : null}
            </td>
            <td className="px-4 py-3">
              <div className="flex flex-wrap justify-end gap-2">
                {actions.includes("arrived") ? (
                  <Button
                    variant="secondary"
                    disabled={busy}
                    busy={busyMatchId === match.match_id}
                    onClick={() => onAction("arrived", match)}
                  >
                    Mark arrived
                  </Button>
                ) : null}
                {actions.includes("confirm") ? (
                  <Button disabled={busy} onClick={() => onAction("confirm", match)}>
                    Confirm donation
                  </Button>
                ) : null}
                {actions.includes("defer") ? (
                  <Button variant="danger" disabled={busy} onClick={() => onAction("defer", match)}>
                    Defer
                  </Button>
                ) : null}
              </div>
            </td>
          </tr>
        );
      })}
    </>
  );
}

function Section({ title, items, ...rest }: Omit<Props, "data"> & { title: string; items: MatchItem[] }) {
  if (items.length === 0) return null;
  return (
    <Card className="overflow-x-auto p-0">
      <h3 className="border-b border-gray-200 px-4 py-3 text-sm font-bold">
        {title} <span className="font-normal text-gray-500">({items.length})</span>
      </h3>
      <table className="w-full text-left text-sm">
        <thead className="text-xs uppercase text-gray-500">
          <tr>
            <th className="px-4 py-2">Donor</th>
            <th className="px-4 py-2">Blood</th>
            <th className="px-4 py-2">Distance</th>
            <th className="px-4 py-2">Status</th>
            <th className="px-4 py-2" />
          </tr>
        </thead>
        <tbody>
          <Rows items={items} {...rest} />
        </tbody>
      </table>
    </Card>
  );
}

export function DonorsPanel({ data, ...rest }: Props) {
  const { coming, waiting, finished } = groupMatches(data.items);
  if (data.items.length === 0) {
    return <Card>No donors have been asked yet.</Card>;
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {(Object.entries(data.counts) as [keyof typeof MATCH_STATUS, number][]).map(([status, count]) => (
          <Badge key={status} tone={MATCH_STATUS[status].tone}>
            {MATCH_STATUS[status].label}: {count}
          </Badge>
        ))}
      </div>
      <Section title="On the way" items={coming} {...rest} />
      <Section title="Asked, waiting for an answer" items={waiting} {...rest} />
      <Section title="Finished" items={finished} {...rest} />
    </div>
  );
}
