"use client";

import Link from "next/link";
import { useState } from "react";

import {
  useCancelRequest,
  useHistory,
  useMatches,
  useMatchAction,
  useNow,
  useRequest,
} from "@/lib/api/hooks";
import { cancelRequestDialog, donorDialog, type ConfirmDialogContent } from "@/lib/domain/dialogs";
import {
  canCancel,
  isOpenRequest,
  REQUEST_STATUS,
  requestExplanation,
  unitsSummary,
  type MatchAction,
} from "@/lib/domain/status";
import type { MatchItem } from "@/lib/domain/types";

import { ConfirmDialog } from "./ConfirmDialog";
import { DonorsPanel } from "./DonorsPanel";
import { Timeline } from "./Timeline";
import { Alert, Badge, Button, Card } from "./ui";

type Pending = { kind: "cancel" } | { kind: "donor"; action: "confirm" | "defer"; match: MatchItem } | null;
type Notice = { tone: "success" | "error"; text: string } | null;

export function RequestDetail({ id }: { id: string }) {
  const request = useRequest(id);
  const open = isOpenRequest(request.data?.status);
  const matches = useMatches(id, open);
  const history = useHistory(id, open);
  const action = useMatchAction(id);
  const cancel = useCancelRequest(id);
  const now = useNow(1000);
  const [pending, setPending] = useState<Pending>(null);
  const [notice, setNotice] = useState<Notice>(null);

  const busy = action.isPending || cancel.isPending;

  function dialogFor(current: Pending): ConfirmDialogContent | null {
    if (!current || !request.data) return null;
    if (current.kind === "cancel") return cancelRequestDialog;
    return donorDialog(current.action, current.match.donor?.full_name ?? null, request.data.blood_type);
  }

  function runDonorAction(kind: MatchAction, match: MatchItem) {
    setNotice(null);
    action.mutate(
      { matchId: match.match_id, action: kind },
      {
        onSuccess: ({ message }) => setNotice({ tone: "success", text: message ?? "Done." }),
        onError: (error) => setNotice({ tone: "error", text: error.message }),
        onSettled: () => setPending(null),
      },
    );
  }

  function confirmPending() {
    if (!pending) return;
    if (pending.kind === "donor") return runDonorAction(pending.action, pending.match);
    setNotice(null);
    cancel.mutate(undefined, {
      onSuccess: ({ message }) => setNotice({ tone: "success", text: message ?? "Request cancelled." }),
      onError: (error) => setNotice({ tone: "error", text: error.message }),
      onSettled: () => setPending(null),
    });
  }

  function onAction(kind: MatchAction, match: MatchItem) {
    if (kind === "arrived") return runDonorAction(kind, match); // harmless, so no confirmation
    setPending({ kind: "donor", action: kind, match });
  }

  if (request.isPending) return <p className="text-gray-500">Loading...</p>;
  if (request.isError || !request.data) {
    return (
      <div className="space-y-3">
        <Alert tone="error">{request.error?.message ?? "This request could not be loaded."}</Alert>
        <Link href="/requests" className="font-semibold text-red-700 hover:underline">
          Back to all requests
        </Link>
      </div>
    );
  }

  const data = request.data;
  const status = REQUEST_STATUS[data.status];
  const units = unitsSummary(data);
  const reason = history.data?.items.find((item) => item.to_status === "unfulfilled")?.note;

  return (
    <div className="space-y-4">
      <Link href="/requests" className="text-sm font-semibold text-red-700 hover:underline">
        ← All requests
      </Link>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            <p className={`text-5xl font-extrabold ${data.urgency === "critical" ? "text-red-700" : ""}`}>
              {data.blood_type}
            </p>
            <div className="space-y-1">
              <Badge tone={status.tone}>{status.label}</Badge>
              <p className="text-sm font-semibold capitalize">{data.urgency}</p>
            </div>
          </div>
          {canCancel(data.status) ? (
            <Button variant="danger" disabled={busy} onClick={() => setPending({ kind: "cancel" })}>
              Cancel request
            </Button>
          ) : null}
        </div>

        <p className="text-sm text-gray-700">{requestExplanation(data, now)}</p>

        <div>
          <div
            className="h-3 overflow-hidden rounded-full bg-gray-100"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={units.needed}
            aria-valuenow={units.confirmed + units.stock}
          >
            <div className="h-full bg-green-600 transition-all" style={{ width: `${units.percent}%` }} />
          </div>
          <p className="mt-1 text-sm text-gray-600">
            {units.confirmed + units.stock} of {units.needed} units covered
            {units.stock > 0 ? ` (${units.stock} from the blood bank's stock)` : ""} · {units.remaining} still
            needed
          </p>
        </div>

        {data.notes ? (
          <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-700">Notes: {data.notes}</p>
        ) : null}
      </Card>

      {data.status === "unfulfilled" ? (
        <Alert tone="error">
          We could not find enough donors for this request. {reason ? `${reason}. ` : ""}Please look for other
          sources of blood.
        </Alert>
      ) : null}
      {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}
      {matches.isError ? (
        <Alert tone="warning">{matches.error.message} Showing the last donor list.</Alert>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          <h2 className="text-lg font-bold">Donors</h2>
          {matches.data ? (
            <DonorsPanel
              data={matches.data}
              requestStatus={data.status}
              busy={busy}
              busyMatchId={action.isPending ? (action.variables?.matchId ?? null) : null}
              onAction={onAction}
            />
          ) : (
            <p className="text-gray-500">Loading donors...</p>
          )}
        </div>
        <Timeline items={history.data?.items ?? []} />
      </div>

      <ConfirmDialog
        dialog={dialogFor(pending)}
        busy={busy}
        onConfirm={confirmPending}
        onCancel={() => setPending(null)}
      />
    </div>
  );
}
