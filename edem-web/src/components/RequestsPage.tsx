"use client";

import Link from "next/link";
import { useState } from "react";

import { useNow, useRequests, type StatusFilter } from "@/lib/api/hooks";
import { REQUEST_STATUS } from "@/lib/domain/status";
import { formatAge, unitsText } from "@/lib/format";

import { Alert, Badge, Button, Card } from "./ui";

const FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "pending_blood_bank", label: "Waiting for blood bank" },
  { value: "matching_donors", label: "Finding donors" },
  { value: "fulfilled", label: "Fulfilled" },
  { value: "unfulfilled", label: "Unfulfilled" },
  { value: "cancelled", label: "Cancelled" },
];

export function RequestsPage() {
  const [status, setStatus] = useState<StatusFilter>("all");
  const [page, setPage] = useState(1);
  const query = useRequests(status, page);
  const now = useNow(30_000);

  const totalPages = query.data ? Math.max(1, Math.ceil(query.data.total / query.data.page_size)) : 1;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-extrabold">Blood requests</h1>
        <Link
          href="/requests/new"
          className="rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800"
        >
          New request
        </Link>
      </div>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by status">
        {FILTERS.map((filter) => (
          <button
            key={filter.value}
            type="button"
            aria-pressed={status === filter.value}
            onClick={() => {
              setStatus(filter.value);
              setPage(1);
            }}
            className={`rounded-full border px-3 py-1 text-sm font-semibold ${
              status === filter.value
                ? "border-red-700 bg-red-50 text-red-700"
                : "border-gray-300 bg-white text-gray-700"
            }`}
          >
            {filter.label}
          </button>
        ))}
      </div>

      {query.isError && !query.data ? <Alert tone="error">{query.error.message}</Alert> : null}
      {query.isError && query.data ? (
        <Alert tone="warning">{query.error.message} Showing the last list.</Alert>
      ) : null}

      <Card className="overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-gray-200 bg-gray-50 text-xs uppercase text-gray-500">
            <tr>
              <th className="px-4 py-3">Blood</th>
              <th className="px-4 py-3">Units</th>
              <th className="px-4 py-3">Urgency</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Sent</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {query.isPending ? (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-gray-500">
                  Loading...
                </td>
              </tr>
            ) : null}
            {query.data?.items.map((request) => (
              <tr key={request.id} className="border-b border-gray-100 last:border-0">
                <td className="px-4 py-3 text-lg font-extrabold">{request.blood_type}</td>
                <td className="px-4 py-3">
                  {request.units_confirmed + request.units_from_inventory} of {request.units_needed}
                  <span className="block text-xs text-gray-500">
                    {unitsText(request.units_remaining)} still needed
                  </span>
                </td>
                <td
                  className={`px-4 py-3 font-semibold capitalize ${request.urgency === "critical" ? "text-red-700" : ""}`}
                >
                  {request.urgency}
                </td>
                <td className="px-4 py-3">
                  <Badge tone={REQUEST_STATUS[request.status].tone}>
                    {REQUEST_STATUS[request.status].label}
                  </Badge>
                </td>
                <td className="px-4 py-3 text-gray-600">{formatAge(request.created_at, now)}</td>
                <td className="px-4 py-3 text-right">
                  <Link
                    href={`/requests/${request.id}`}
                    className="font-semibold text-red-700 hover:underline"
                  >
                    Open
                  </Link>
                </td>
              </tr>
            ))}
            {query.data && query.data.items.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-6 text-gray-500">
                  No requests here yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </Card>

      {totalPages > 1 ? (
        <div className="flex items-center justify-between">
          <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <span className="text-sm text-gray-600">
            Page {page} of {totalPages}
          </span>
          <Button variant="secondary" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </div>
      ) : null}
    </div>
  );
}
