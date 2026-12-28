"use client";

import { holderCan } from "@/lib/cloud-permissions";
import { useRouter } from "next/navigation";
import {
  CalendarClock,
  Images,
  ListChecks,
  Megaphone,
  Plus,
  Workflow,
} from "lucide-react";
import { useState } from "react";
import { Field } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import type {
  CloudProduct,
  CloudReleaseSummary,
} from "@/lib/cloud-release-contract";
import type { CloudWorkspace } from "@/lib/cloud-contract";
import { allPages, api, call } from "@/api/client";
import { formText } from "./api-client";
import { IntentLink } from "./intent-link";
import { PageHeader } from "./page-header";
import { ChannelMark, ReleaseStatusPill } from "./release-display";
import { RelativeTime } from "./relative-time";
import { useToast } from "./toast";
import { UpgradeLink } from "./upgrade-link";
import { ViewTabs } from "./view-tabs";

const stateTabs = [
  { id: "active", label: "Active" },
  { id: "archived", label: "Archived" },
];

function NewReleaseDialog({
  products,
  productId,
  onClose,
}: {
  products: CloudProduct[];
  productId: string;
  onClose: () => void;
}) {
  const router = useRouter();
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="New release"
      submitLabel="Create release"
      onSubmit={async (form) => {
        const { id } = await call(
          api.POST("/releases", {
            body: {
              productId: formText(form, "product"),
              version: formText(form, "version"),
              name: formText(form, "name"),
              since: formText(form, "since") || null,
              targetDate: formText(form, "targetDate") || null,
            },
          }),
        );
        router.push(`/cloud/releases/${id}`);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Product" htmlFor="release-product">
          <Select
            id="release-product"
            name="product"
            defaultValue={productId || products[0]?.id}
            required
          >
            {products.map((product) => (
              <option key={product.id} value={product.id}>
                {product.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Version" htmlFor="release-version">
          <Input
            id="release-version"
            name="version"
            required
            maxLength={40}
            placeholder="42.1"
            autoFocus
          />
        </Field>
      </div>
      <Field label="Name" htmlFor="release-name">
        <Input
          id="release-name"
          name="name"
          maxLength={120}
          placeholder="Automations"
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Shipped since" htmlFor="release-since">
          <Input id="release-since" name="since" type="date" />
        </Field>
        <Field label="Launch date" htmlFor="release-target">
          <Input id="release-target" name="targetDate" type="date" />
        </Field>
      </div>
    </FormDialog>
  );
}

export function ReleaseList({
  workspace,
  products,
  initial,
}: {
  workspace: CloudWorkspace;
  products: CloudProduct[];
  initial: CloudReleaseSummary[];
}) {
  const [productId, setProductId] = useState("");
  const [creating, setCreating] = useState(false);
  const [archived, setArchived] = useState<CloudReleaseSummary[] | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const toast = useToast();
  const admin = holderCan(workspace.actor, "releases.manage");
  const canWrite = holderCan(workspace.actor, "releases.edit");
  const included = workspace.plan.features.includes("releases");
  const releases = (showArchived ? (archived ?? []) : initial).filter(
    (release) => !productId || release.productId === productId,
  );
  async function showReleases(next: boolean) {
    setShowArchived(next);
    if (!next) {
      setArchived(null);
      return;
    }
    try {
      setArchived(
        await allPages((cursor) =>
          call(
            api.GET("/releases", {
              params: { query: { archived: "true", cursor, limit: 100 } },
            }),
          ),
        ),
      );
    } catch (reason) {
      setShowArchived(false);
      toast(reason instanceof Error ? reason.message : "Try again.", "error");
    }
  }
  return (
    <>
      <PageHeader title="Releases">
        <Button variant="outline" asChild>
          <IntentLink href="/cloud/releases/pipelines">
            <Workflow />
            Pipelines
          </IntentLink>
        </Button>
        {canWrite && !included && <UpgradeLink actor={workspace.actor} />}
        {canWrite && included && products.length > 0 && (
          <Button data-create="" onClick={() => setCreating(true)}>
            <Plus />
            New release
          </Button>
        )}
      </PageHeader>
      {products.length > 0 && (
        <div className="cloud-toolbar">
          <ViewTabs
            label="State"
            tabs={stateTabs}
            current={showArchived ? "archived" : "active"}
            onSelect={(id) => void showReleases(id === "archived")}
          />
          {products.length > 1 && (
            <div className="cloud-toolbar-end">
              <Select
                aria-label="Product"
                value={productId}
                onChange={(event) => setProductId(event.target.value)}
              >
                <option value="">All products</option>
                {products.map((product) => (
                  <option key={product.id} value={product.id}>
                    {product.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
        </div>
      )}
      {!products.length ? (
        <div className="cloud-empty">
          <Megaphone aria-hidden="true" />
          <p>No products yet.</p>
          {admin && included && (
            <IntentLink href="/cloud/releases/products">
              Set up a product
            </IntentLink>
          )}
        </div>
      ) : showArchived && !archived ? null : !releases.length ? (
        <div className="cloud-empty">
          <Megaphone aria-hidden="true" />
          <p>{showArchived ? "No archived releases." : "No releases yet."}</p>
        </div>
      ) : (
        <ul className="cloud-release-list" aria-label="Releases">
          {releases.map((release) => (
            <li key={release.id}>
              <IntentLink
                href={`/cloud/releases/${release.id}`}
                data-list-item=""
              >
                <span
                  className="cloud-release-badge"
                  style={{
                    backgroundImage: `linear-gradient(135deg, ${release.brand.primary}, ${release.brand.accent})`,
                  }}
                >
                  {release.productName.slice(0, 1).toUpperCase()}
                </span>
                <span className="cloud-release-title">
                  <strong>
                    {release.productName} {release.version}
                  </strong>
                  <span>{release.name || "Untitled release"}</span>
                </span>
                <span className="cloud-release-meta">
                  <span title="Shipped issues">
                    <ListChecks size={13} aria-hidden="true" />
                    {release.itemCount}
                  </span>
                  <span title="Media">
                    <Images size={13} aria-hidden="true" />
                    {release.mediaCount}
                  </span>
                  {release.nextScheduledAt ? (
                    <span title="Next post">
                      <CalendarClock size={13} aria-hidden="true" />
                      {new Date(release.nextScheduledAt).toLocaleString(
                        undefined,
                        {
                          dateStyle: "medium",
                          timeStyle: "short",
                        },
                      )}
                    </span>
                  ) : release.targetDate ? (
                    <span title="Launch date">
                      <CalendarClock size={13} aria-hidden="true" />
                      {new Date(
                        `${release.targetDate}T00:00:00`,
                      ).toLocaleDateString(undefined, {
                        dateStyle: "medium",
                      })}
                    </span>
                  ) : null}
                </span>
                <span className="cloud-release-channels">
                  {release.channels.map((channel, index) => (
                    <ChannelMark
                      key={index}
                      kind={channel.kind}
                      state={channel.state}
                    />
                  ))}
                </span>
                <ReleaseStatusPill status={release.status} />
                <span className="cloud-release-updated">
                  <RelativeTime value={release.updatedAt} compact />
                </span>
              </IntentLink>
            </li>
          ))}
        </ul>
      )}
      {creating && (
        <NewReleaseDialog
          products={products}
          productId={productId}
          onClose={() => setCreating(false)}
        />
      )}
    </>
  );
}
