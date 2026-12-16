import { LedgerRef } from '@/components/ledger-ref';
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  ArrowLeft,
  Ban,
  FlaskConical,
  Layers,
  Pencil,
  Printer,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/auth/use-auth";
import { can } from "@/nav/menus";
import { api } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { Attachments } from "@/components/attachments";
import { BarsEditor, BarsTable } from "./bars";
import { checkBars, diffBars, toPiece, toRow, withKarat } from "./bar-rows";
import { StatusBadge } from "./parts";
import { NewLotDialog } from "../lab/new-lot";

// A reception: details, bars (edit as a table, send to the lab) and cancel. Editing stops
// once it is invoiced, closed or cancelled; the API also enforces who may edit after approval.

const EDITABLE = ["received", "in_lab", "tested"];

function CancelDialog({ open, onClose, onConfirm, saving }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("reception.cancelTitle")}</DialogTitle>
          <DialogDescription>{t("reception.cancelText")}</DialogDescription>
        </DialogHeader>
        <Textarea
          aria-label={t("reception.reason")}
          placeholder={t("reception.reason")}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
        />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("reception.keep")}
          </Button>
          <Button
            variant="destructive"
            disabled={!reason.trim() || saving}
            onClick={() => onConfirm(reason.trim())}
          >
            {t("reception.cancelConfirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function ReceptionView() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [rows, setRows] = useState(null); // bar rows while editing, else null
  const [barErrors, setBarErrors] = useState({});
  const [selected, setSelected] = useState([]);
  const [cancelling, setCancelling] = useState(false);
  const [retest, setRetest] = useState(false);
  const q = useQuery({
    queryKey: ["receptions", "one", id],
    queryFn: async () => (await api(`/bullion/receptions/${id}`)).data,
  });

  const done = (msg) => (res) => {
    qc.setQueryData(["receptions", "one", id], res.data);
    qc.invalidateQueries({ queryKey: ["receptions", "list"] });
    if (msg) toast.success(msg);
  };
  // Saves edited bars one call at a time (removed, changed, then new), then reloads.
  const saveBars = useMutation({
    meta: { silent: true },
    mutationFn: async (rows) => {
      const { add, change, remove } = diffBars(q.data.items, rows);
      const base = `/bullion/receptions/${id}/items`;
      for (const i of remove) await api(`${base}/${i.id}`, { method: "DELETE" });
      for (const r of change)
        await api(`${base}/${r.id}`, { method: "PUT", body: toPiece(r) });
      for (const r of add) await api(base, { method: "POST", body: toPiece(r) });
      return api(`/bullion/receptions/${id}`);
    },
    onSuccess: (res) => (done(t("setup.saved"))(res), setRows(null)),
    onError: (e) => (toast.error(e.message), qc.invalidateQueries({ queryKey: ["receptions", "one", id] })),
  });
  const toLab = useMutation({
    mutationFn: () =>
      api(`/bullion/receptions/${id}/send-to-lab`, {
        method: "POST",
        body: { item_ids: selected },
      }),
    onSuccess: (res) => (
      done(t("reception.sentToLab", { count: selected.length }))(res),
      setSelected([])
    ),
  });
  const counting = useMutation({
    mutationFn: ({ item, reportId }) =>
      api(`/bullion/receptions/${id}/items/${item.id}/counting-report`, {
        method: "PUT",
        body: { lab_report_id: reportId },
      }),
    onSuccess: done(t("bars.countingSaved")),
  });
  const cancel = useMutation({
    mutationFn: (reason) =>
      api(`/bullion/receptions/${id}/cancel`, {
        method: "POST",
        body: { reason },
      }),
    onSuccess: (res) => (
      done(t("reception.cancelled"))(res),
      setCancelling(false)
    ),
  });

  const back = (
    <Link
      to="/bullion/reception"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline"
    >
      <ArrowLeft className="size-4" /> {t("nav.reception")}
    </Link>
  );
  if (q.isPending) return <Skeleton className="h-60" />;
  if (q.isError) {
    return (
      <div className="space-y-4">
        {back}
        <p className="text-muted-foreground">{t("reception.notFound")}</p>
      </div>
    );
  }
  const r = q.data;
  const editable =
    can(user, "bullion", "bullion.reception.manage") &&
    EDITABLE.includes(r.status);
  const picked = r.items.filter((i) => selected.includes(i.id));
  const allReceived = picked.length > 0 && picked.every((i) => i.status === "received");
  const allTested = picked.length > 0 && picked.every((i) => i.lab_reports?.length);
  const testedBy = [...new Set(picked.flatMap((i) => (i.lab_reports ?? []).map((x) => x.lab?.id).filter(Boolean)))];
  const saveEdit = () => {
    // One purity per reception: with an agreed carat every bar takes it.
    const fixedRows = withKarat(rows, r.agreed_karat == null ? "" : Number(r.agreed_karat));
    const errs = checkBars(fixedRows, t);
    setBarErrors(errs);
    if (!rows.length) return toast.error(t("bars.none"));
    if (Object.keys(errs).length) return toast.error(t("bars.fix"));
    saveBars.mutate(fixedRows);
  };
  const details = [
    [
      "reception.supplier",
      <Link
        key="p"
        className="hover:underline"
        to={`/bullion/parties/${r.party.id}`}
      >
        {r.party.name}
      </Link>,
    ],
    ["parties.agent", r.agent?.name ?? t("parties.direct")],
    ["reception.office", r.location.name],
    ["bars.agreed", r.agreed_karat == null ? null : `${Number(r.agreed_karat)} K`],
    ["reception.receivedAt", dateTime(r.received_at)],
    [
      "reception.receivedBy",
      r.received_by
        ? `${r.received_by.first_name} ${r.received_by.last_name}`
        : null,
    ],
    [
      "reception.deliveredBy",
      [r.delivered_by_name, r.delivered_by_phone].filter(Boolean).join(" · "),
    ],
    ["reception.remarks", r.remarks],
  ];

  return (
    <div className="space-y-6">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight">
            {r.reception_no}
          </h1>
          <LedgerRef value={r.ledger_ref} />
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <StatusBadge status={r.status} />
            <Badge variant="secondary">{t(`metal.${r.metal}`)}</Badge>
            <Badge variant="secondary">
              {t(`reception.entry.${r.entry_type}`)}
            </Badge>
            {r.approval_request && (
              <Badge
                variant="outline"
                className="border-transparent bg-warning-soft text-warning"
              >
                {t(`reception.approval.${r.approval_request.status}`)}
              </Badge>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link
              to={`/print/bullion/reception/${r.id}`}
              target="_blank"
              rel="noreferrer"
            >
              <Printer /> {t("slip.printSlip")}
            </Link>
          </Button>
          {editable && (
            <>
              <Button variant="outline" onClick={() => navigate("edit")}>
                <Pencil /> {t("reception.editShort")}
              </Button>
              <Button
                variant="outline"
                className="text-destructive"
                onClick={() => setCancelling(true)}
              >
                <Ban /> {t("reception.cancelShort")}
              </Button>
            </>
          )}
        </div>
      </div>

      <dl className="grid gap-x-8 gap-y-4 rounded-lg border bg-card p-5 sm:grid-cols-2 lg:grid-cols-3">
        {details.map(([k, v]) => (
          <div key={k}>
            <dt className="text-sm text-muted-foreground">{t(k)}</dt>
            <dd className="font-medium">{v || "—"}</dd>
          </div>
        ))}
      </dl>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{t("bars.title")}</h2>
          {editable && !rows && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={!allReceived || toLab.isPending}
                onClick={() => toLab.mutate()}
              >
                <FlaskConical />{" "}
                {t("reception.sendToLab", { count: allReceived ? picked.length : 0 })}
              </Button>
              <Button
                variant="outline"
                disabled={!allTested}
                onClick={() => setRetest(true)}
              >
                <Layers /> {t("bars.retest", { count: allTested ? picked.length : 0 })}
              </Button>
              <Button
                variant="outline"
                onClick={() => (setRows(r.items.map(toRow)), setBarErrors({}), setSelected([]))}
              >
                <Pencil /> {t("bars.edit")}
              </Button>
            </div>
          )}
        </div>
        {rows ? (
          <div className="space-y-3">
            <BarsEditor
              rows={rows}
              onChange={setRows}
              defaultKarat={r.agreed_karat == null ? "" : String(Number(r.agreed_karat))}
              errors={barErrors}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setRows(null)}>
                {t("setup.cancel")}
              </Button>
              <Button disabled={saveBars.isPending} onClick={saveEdit}>
                {t("bars.save")}
              </Button>
            </div>
          </div>
        ) : (
          <BarsTable
            items={r.items}
            select={
              editable
                ? {
                    ids: selected,
                    onChange: setSelected,
                    can: (p) =>
                      p.status === "received" || (p.lab_reports?.length > 0 && !["invoiced", "returned"].includes(p.status)),
                  }
                : undefined
            }
            onCounting={editable ? (item, reportId) => counting.mutate({ item, reportId }) : undefined}
          />
        )}
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold">{t("files.title")}</h2>
        <Attachments
          tableName="bullion_reception"
          recordId={r.id}
          canEdit={
            can(user, "bullion", "bullion.reception.manage") &&
            r.status !== "cancelled"
          }
        />
      </div>

      <NewLotDialog
        open={retest}
        type="retest"
        onClose={() => (setRetest(false), setSelected([]))}
        pieces={selected}
        metal={r.metal}
        locationId={r.location.id}
        exclude={testedBy}
      />
      <CancelDialog
        open={cancelling}
        onClose={() => setCancelling(false)}
        onConfirm={(reason) => cancel.mutate(reason)}
        saving={cancel.isPending}
      />
    </div>
  );
}
