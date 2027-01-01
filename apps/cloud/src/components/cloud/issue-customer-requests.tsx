"use client";

import { useCallback, useEffect, useState } from "react";
import { Select } from "@/components/ui/select";
import {
  allPages,
  api,
  call,
  type Customer,
  type CustomerRequest,
} from "@/api/client";
import { requestChannelLabels } from "@/lib/cloud-customer-request-contract";
import { useToast } from "./toast";

export function IssueCustomerRequests({
  issueId,
  initial,
  writable,
}: {
  issueId: string;
  initial: CustomerRequest[];
  writable: boolean;
}) {
  const toast = useToast();
  const [requests, setRequests] = useState(initial);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const load = useCallback(
    (signal?: AbortSignal) =>
      allPages((cursor) =>
        call(
          api.GET("/customer-requests", {
            params: { query: { issueId, cursor, limit: 100 } },
            signal,
          }),
        ),
      ).then((result) => {
        if (!signal?.aborted) setRequests(result);
      }),
    [issueId],
  );
  useEffect(() => {
    const abort = new AbortController();
    load(abort.signal).catch(() => undefined);
    return () => abort.abort();
  }, [load]);
  useEffect(() => {
    if (!writable || !requests.length || customers.length) return;
    const abort = new AbortController();
    allPages((cursor) =>
      call(
        api.GET("/customers", {
          params: { query: { cursor, limit: 100 } },
          signal: abort.signal,
        }),
      ),
    )
      .then(setCustomers)
      .catch(() => undefined);
    return () => abort.abort();
  }, [writable, requests.length, customers.length]);
  if (!requests.length) return null;
  async function link(requestId: string, customerId: string | null) {
    try {
      await call(
        api.PATCH("/customer-requests/{requestId}", {
          params: { path: { requestId } },
          body: { customerId },
        }),
      );
      await load();
    } catch (reason) {
      toast(reason instanceof Error ? reason.message : "Try again.", "error");
    }
  }
  return (
    <section className="cloud-aside-section" aria-label="Customer requests">
      <header>
        <h2>Customer requests · {requests.length}</h2>
      </header>
      <ul className="cloud-aside-requests">
        {requests.map((request) => (
          <li key={request.id}>
            {writable ? (
              <Select
                aria-label={`Customer for ${request.title}`}
                value={request.customerId ?? ""}
                onChange={(event) =>
                  void link(request.id, event.target.value || null)
                }
              >
                <option value="">{request.requester || "Unknown"}</option>
                {request.customerId &&
                  !customers.some(
                    (customer) => customer.id === request.customerId,
                  ) && (
                    <option value={request.customerId}>
                      {request.customerName}
                    </option>
                  )}
                {customers.map((customer) => (
                  <option key={customer.id} value={customer.id}>
                    {customer.name}
                  </option>
                ))}
              </Select>
            ) : (
              <strong>
                {request.customerName ?? (request.requester || "Unknown")}
              </strong>
            )}
            <span>
              {requestChannelLabels[request.channel]}
              {request.mentions > 1 && ` · ${request.mentions}×`}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
