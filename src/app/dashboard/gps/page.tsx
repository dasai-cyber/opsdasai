"use client";

import React, { useEffect, useMemo, useState, useCallback } from "react";
import * as XLSX from "xlsx";
import {
  Navigation, Table2, Map as MapIcon, Search, Calendar, User, Download, RefreshCw,
  ExternalLink, X, Route, Package, Clock, AlertTriangle, Link2, Maximize2, Minimize2, Check,
  Pencil, Trash2, Copy, Save, CheckCircle2,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { formatDate } from "@/lib/utils";

// ─── Constantes & Tipos ──────────────────────────────────────────────────────
const VUELTAS = [1, 2, 3, 4, 5, 6, 7] as const;

const LOCALES_LIST = [
  "L41 HUECHURABA",
  "L45 MAIPU",
  "L95 LA REINA",
  "L32 GRAN AVENIDA",
  "L48 CORDILLERA",
  "L76 DEPARTAMENTAL",
  "L83 LA FLORIDA",
  "L73 PUENTE ALTO",
  "L682 HI SAN JOAQUIN",
  "L693 LA PINTANA",
  "L87 SANTA ROSA",
  "L54 VICUÑA MACKENNA",
  "L80 LOS MORROS",
  "L798 SAN BERNARDO",
  "WALMART PAQUETERIA",
  "DHL",
];

interface GpsRow {
  id: string;
  fecha: string;
  asignadoA: string;
  patente: string;
  vehiculo: string;
  local: string;
  horaInicio: string;
  horaTermino: string;
  v: string[];  // V1..V7
  sg: string[]; // SG1..SG7
  vueltasCount: number;
  sgTotal: number;
  raw: Record<string, any>; // data original (se conserva al editar/duplicar)
}

interface ChoferOption {
  name: string;
  patente: string;
  vehiculo: string;
}

type FormState = Record<string, string>;

const EMPTY_FORM: FormState = {
  fecha: "", asignadoA: "", patente: "", vehiculo: "", local: "", horaInicio: "", horaTermino: "",
  v1: "", v2: "", v3: "", v4: "", v5: "", v6: "", v7: "",
  sg1: "", sg2: "", sg3: "", sg4: "", sg5: "", sg6: "", sg7: "",
};

const LS_URL_KEY = "gps_panel_url";
const ENV_URL = process.env.NEXT_PUBLIC_GPS_PANEL_URL || "";

// ─── Helpers ─────────────────────────────────────────────────────────────────
const toNum = (v: unknown): number => {
  if (v === null || v === undefined || v === "") return 0;
  const n = parseFloat(String(v).replace(",", "."));
  return isNaN(n) ? 0 : n;
};

const normalizeVehiculoType = (v?: string): string => {
  if (!v) return "";
  const s = v.toLowerCase().trim();
  if (s.includes("camion") || s.includes("camión")) return "Camión";
  if (s.includes("furgon") || s.includes("furgón")) return "Furgón";
  return v.trim();
};

const normalizeVStatus = (v?: string): string => {
  const s = (v || "").trim();
  if (!s) return "";
  const up = s.toUpperCase();
  if (up === "OK" || up === "NO") return up;
  return s;
};

const normalizeDate = (d: string | undefined): string => {
  if (!d) return "";
  const s = String(d).trim();
  const ymd = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymd) return `${ymd[1]}-${ymd[2].padStart(2, "0")}-${ymd[3].padStart(2, "0")}`;
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  return s;
};

const normalizeTime = (t: string | undefined): string => {
  if (!t) return "";
  const m = String(t).trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return "";
  return `${m[1].padStart(2, "0")}:${m[2]}`;
};

const duracion = (ini: string, fin: string): string => {
  const a = ini?.match(/^(\d{1,2}):(\d{2})/);
  const b = fin?.match(/^(\d{1,2}):(\d{2})/);
  if (!a || !b) return "—";
  let min = +b[1] * 60 + +b[2] - (+a[1] * 60 + +a[2]);
  if (min < 0) min += 24 * 60; // turno que cruza medianoche
  return `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m`;
};

const isSafeHttpUrl = (u: string): boolean => {
  try {
    const p = new URL(u);
    return p.protocol === "https:" || p.protocol === "http:";
  } catch {
    return false;
  }
};

function VBadge({ value }: { value: string }) {
  const v = (value || "").trim();
  if (!v) return <span className="text-slate-600">—</span>;
  const up = v.toUpperCase();
  if (up === "OK") return <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/25">OK</span>;
  if (up === "NO") return <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-500/15 text-red-400 border border-red-500/25">NO</span>;
  return <span className="text-slate-200">{v}</span>;
}

// ─── Página ──────────────────────────────────────────────────────────────────
export default function GpsPage() {
  const [tab, setTab] = useState<"tabla" | "mapa">("tabla");

  // Datos
  const [rows, setRows] = useState<GpsRow[]>([]);
  const [choferesCatalog, setChoferesCatalog] = useState<ChoferOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lastUpdate, setLastUpdate] = useState<Date | null>(null);

  // Filtros
  const [search, setSearch] = useState("");
  const [chofer, setChofer] = useState("all");
  const [fechaDesde, setFechaDesde] = useState("");
  const [fechaHasta, setFechaHasta] = useState("");

  // Mapa
  const [panelUrl, setPanelUrl] = useState("");
  const [urlDraft, setUrlDraft] = useState("");
  const [editingUrl, setEditingUrl] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);

  // Editar / Duplicar / Eliminar
  const [editing, setEditing] = useState<GpsRow | null>(null);
  const [isDuplicatedCopy, setIsDuplicatedCopy] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    const saved = typeof window !== "undefined" ? localStorage.getItem(LS_URL_KEY) || "" : "";
    const initial = saved || ENV_URL;
    setPanelUrl(initial);
    setUrlDraft(initial);
  }, []);

  const fetchData = useCallback(async () => {
    setError("");
    const [serviciosRes, tecnicosRes] = await Promise.all([
      supabase
        .from("servicios")
        .select("*")
        .or("data->>categoria.eq.gps,data->>type.eq.gps,id.like.gps-%"),
      supabase.from("tecnicos").select("*"),
    ]);

    const techPpuMap: Record<string, string> = {};
    if (tecnicosRes.data) {
      const catalog: ChoferOption[] = [];
      tecnicosRes.data.forEach((t: any) => {
        const name = (t.data?.name || t.name || "").trim();
        const patente = (t.data?.patente || "").toUpperCase().trim();
        const vehiculo = normalizeVehiculoType(t.data?.tipoVehiculo || "");
        if (patente && vehiculo) techPpuMap[patente] = vehiculo;
        if (name) catalog.push({ name, patente, vehiculo });
      });
      catalog.sort((a, b) => a.name.localeCompare(b.name, "es"));
      setChoferesCatalog(catalog);
    }

    if (serviciosRes.error) {
      setError(serviciosRes.error.message);
      setLoading(false);
      return;
    }

    const parsed: GpsRow[] = (serviciosRes.data || []).map((r: any) => {
      const dt = r.data || {};
      const v = VUELTAS.map((n) => String(dt[`v${n}`] ?? ""));
      const sg = VUELTAS.map((n) => String(dt[`sg${n}`] ?? (n === 1 ? dt.sg ?? "" : "")));
      const patente = (dt.patente || "").trim();
      const vehiculo = dt.vehiculo || techPpuMap[patente.toUpperCase()] || "";
      return {
        id: r.id,
        fecha: dt.fecha || "",
        asignadoA: dt.asignadoA || "",
        patente,
        vehiculo,
        local: dt.local || "",
        horaInicio: dt.horaInicio || "",
        horaTermino: dt.horaTermino || "",
        v,
        sg,
        vueltasCount: v.filter((x) => x.trim() !== "").length,
        sgTotal: sg.reduce((a, x) => a + toNum(x), 0),
        raw: dt,
      };
    });

    parsed.sort((a, b) => {
      const d = normalizeDate(b.fecha).localeCompare(normalizeDate(a.fecha));
      return d !== 0 ? d : (b.horaInicio || "").localeCompare(a.horaInicio || "");
    });

    setRows(parsed);
    setLastUpdate(new Date());
    setLoading(false);
  }, []);

  // Carga + tiempo real
  useEffect(() => {
    fetchData();
    const channel = supabase
      .channel("gps-servicios-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "servicios" }, () => fetchData())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchData]);

  // Cerrar modal con Escape
  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) {
        setEditing(null);
        setIsDuplicatedCopy(false);
        setSaveError("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, saving]);

  // ─── Editar / Duplicar / Eliminar ─────────────────────────────────────────
  const closeModal = () => {
    if (saving) return;
    setEditing(null);
    setIsDuplicatedCopy(false);
    setSaveError("");
  };

  const openEdit = (r: GpsRow, duplicated = false) => {
    const f: FormState = {
      fecha: normalizeDate(r.fecha),
      asignadoA: r.asignadoA,
      patente: r.patente,
      vehiculo: normalizeVehiculoType(r.vehiculo),
      local: r.local,
      horaInicio: normalizeTime(r.horaInicio),
      horaTermino: normalizeTime(r.horaTermino),
    };
    VUELTAS.forEach((n, i) => {
      f[`v${n}`] = normalizeVStatus(r.v[i]);
      f[`sg${n}`] = r.sg[i];
    });
    setForm(f);
    setSaveError("");
    setIsDuplicatedCopy(duplicated);
    setEditing(r);
  };

  const handleChoferChange = (val: string) => {
    const match = choferesCatalog.find((c) => c.name.toLowerCase() === val.trim().toLowerCase());
    setForm((prev) => ({
      ...prev,
      asignadoA: val,
      patente: match?.patente ? match.patente : prev.patente,
      vehiculo: match?.vehiculo ? match.vehiculo : prev.vehiculo,
    }));
  };

  const handlePatenteChange = (val: string) => {
    const upper = val.toUpperCase();
    const match = choferesCatalog.find((c) => c.patente && c.patente === upper.trim());
    setForm((prev) => ({
      ...prev,
      patente: upper,
      vehiculo: match?.vehiculo ? match.vehiculo : prev.vehiculo,
    }));
  };

  const buildData = (base: Record<string, any>, f: FormState) => {
    const data: Record<string, any> = {
      ...base,
      type: "gps",
      categoria: "gps",
      fecha: f.fecha,
      asignadoA: f.asignadoA.trim(),
      patente: f.patente.trim().toUpperCase(),
      vehiculo: f.vehiculo,
      local: f.local.trim(),
      horaInicio: f.horaInicio,
      horaTermino: f.horaTermino,
    };
    VUELTAS.forEach((n) => {
      data[`v${n}`] = f[`v${n}`] || "";
      data[`sg${n}`] = f[`sg${n}`] || "";
    });
    if ("sg" in base || f.sg1) data.sg = f.sg1 || "";
    return data;
  };

  const handleSave = async () => {
    if (!editing) return;
    setSaving(true);
    setSaveError("");
    const { error: err } = await supabase
      .from("servicios")
      .update({ data: buildData(editing.raw, form) })
      .eq("id", editing.id);
    setSaving(false);
    if (err) {
      setSaveError("No se pudo guardar: " + err.message);
      return;
    }
    setEditing(null);
    setIsDuplicatedCopy(false);
    fetchData();
  };

  const handleDelete = async (r: GpsRow) => {
    const quien = r.asignadoA || "sin chofer";
    if (!window.confirm(`¿Eliminar el turno de ${quien} (${formatDate(r.fecha) || "sin fecha"})?\n\nEsta acción no se puede deshacer.`)) return;
    setBusyId(r.id);
    const { error: err } = await supabase.from("servicios").delete().eq("id", r.id);
    setBusyId(null);
    if (err) {
      alert("No se pudo eliminar: " + err.message);
      return;
    }
    setRows((prev) => prev.filter((x) => x.id !== r.id));
  };

  const handleDuplicate = async (r: GpsRow) => {
    setBusyId(r.id);
    const newId = `gps-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const dupData = { ...r.raw, type: "gps", categoria: "gps" };
    const { error: err } = await supabase
      .from("servicios")
      .insert({ id: newId, data: dupData });
    setBusyId(null);
    if (err) {
      alert("No se pudo duplicar: " + err.message);
      return;
    }
    await fetchData();
    openEdit({ ...r, id: newId, raw: dupData }, true);
  };

  // Listas de opciones
  const choferes = useMemo(
    () => Array.from(new Set(rows.map((r) => r.asignadoA).filter(Boolean))).sort((a, b) => a.localeCompare(b, "es")),
    [rows]
  );

  const allChoferNames = useMemo(
    () => Array.from(new Set([...choferesCatalog.map((c) => c.name), ...choferes])).sort((a, b) => a.localeCompare(b, "es")),
    [choferesCatalog, choferes]
  );

  const allPatentes = useMemo(
    () => Array.from(new Set([...choferesCatalog.map((c) => c.patente), ...rows.map((r) => r.patente)].filter(Boolean))).sort(),
    [choferesCatalog, rows]
  );

  const allLocales = useMemo(
    () => Array.from(new Set([...LOCALES_LIST, ...rows.map((r) => r.local).filter(Boolean)])),
    [rows]
  );

  const modalVueltasCount = useMemo(
    () => VUELTAS.filter((n) => (form[`v${n}`] || "").trim() !== "").length,
    [form]
  );

  const modalSgTotal = useMemo(
    () => VUELTAS.reduce((acc, n) => acc + toNum(form[`sg${n}`]), 0),
    [form]
  );

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (chofer !== "all" && r.asignadoA !== chofer) return false;
      const d = normalizeDate(r.fecha);
      if (fechaDesde && d && d < fechaDesde) return false;
      if (fechaHasta && d && d > fechaHasta) return false;
      if (s && !`${r.asignadoA} ${r.patente} ${r.local}`.toLowerCase().includes(s)) return false;
      return true;
    });
  }, [rows, chofer, fechaDesde, fechaHasta, search]);

  const stats = useMemo(
    () => ({
      turnos: filtered.length,
      choferes: new Set(filtered.map((r) => r.asignadoA).filter(Boolean)).size,
      vueltas: filtered.reduce((a, r) => a + r.vueltasCount, 0),
      sg: filtered.reduce((a, r) => a + r.sgTotal, 0),
    }),
    [filtered]
  );

  const hasFilters = !!(search || chofer !== "all" || fechaDesde || fechaHasta);

  const exportExcel = () => {
    const data = filtered.map((r) => {
      const o: Record<string, string | number> = {
        Fecha: formatDate(r.fecha),
        Chofer: r.asignadoA,
        PPU: r.patente,
        Vehículo: r.vehiculo,
        Local: r.local,
        "Hora Inicio": r.horaInicio,
        "Hora Término": r.horaTermino,
        Duración: duracion(r.horaInicio, r.horaTermino),
      };
      VUELTAS.forEach((n, i) => {
        o[`V${n}`] = r.v[i];
        o[`SG${n}`] = r.sg[i] === "" ? "" : toNum(r.sg[i]);
      });
      o["Total Vueltas"] = r.vueltasCount;
      o["Total SG"] = r.sgTotal;
      return o;
    });
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "GPS Turnos");
    XLSX.writeFile(wb, `GPS-Turnos-${new Date().toISOString().split("T")[0]}.xlsx`);
  };

  const saveUrl = () => {
    const u = urlDraft.trim();
    if (u && !isSafeHttpUrl(u)) {
      alert("Ingresa una URL válida que empiece con https://");
      return;
    }
    setPanelUrl(u);
    localStorage.setItem(LS_URL_KEY, u);
    setEditingUrl(false);
    setIframeKey((k) => k + 1);
  };

  // ─── UI ────────────────────────────────────────────────────────────────────
  return (
    <div className="flex-1 flex flex-col min-h-0" style={{ background: "#0a0a0b" }}>
      {/* Header */}
      <div className="p-6 pb-0 border-b border-white/5" style={{ background: "rgba(255,255,255,0.02)" }}>
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl flex items-center justify-center shadow-lg shadow-pink-500/10" style={{ background: "linear-gradient(135deg, #ff5aac, #5600d4)", color: "white" }}>
              <Navigation size={20} />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-slate-100">GPS</h1>
              <p className="text-xs text-slate-400 mt-0.5">Turnos, vueltas (V1–V7) y SG (SG1–SG7) en vivo, más el mapa GPS de la flota.</p>
            </div>
          </div>
          {tab === "tabla" && (
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-500 hidden sm:inline">
                {lastUpdate ? `Actualizado ${lastUpdate.toLocaleTimeString("es-CL")}` : ""}
              </span>
              <button onClick={fetchData} className="px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 border border-white/10 bg-white/5 text-slate-200 hover:bg-white/10 cursor-pointer">
                <RefreshCw size={14} /> Actualizar
              </button>
              <button
                onClick={exportExcel}
                disabled={filtered.length === 0}
                className="px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-2 bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/30 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                <Download size={14} /> Exportar Excel
              </button>
            </div>
          )}
        </div>

        {/* Pestañas */}
        <div className="flex gap-1 mt-5">
          {([
            { id: "tabla", label: "Turnos y Vueltas", icon: Table2 },
            { id: "mapa", label: "Mapa GPS en Vivo", icon: MapIcon },
          ] as const).map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`px-4 py-2.5 text-sm font-semibold flex items-center gap-2 rounded-t-lg border-b-2 transition-colors cursor-pointer ${
                  active ? "text-white border-[#ff5aac] bg-white/[0.04]" : "text-slate-400 border-transparent hover:text-slate-200"
                }`}
              >
                <Icon size={15} /> {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Pestaña 1: Tabla ── */}
      {tab === "tabla" && (
        <div className="flex-1 flex flex-col p-6 gap-4 min-h-0">
          {/* Resumen */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: "Turnos", value: stats.turnos, icon: Clock, color: "text-blue-400" },
              { label: "Choferes", value: stats.choferes, icon: User, color: "text-purple-400" },
              { label: "Vueltas registradas", value: stats.vueltas, icon: Route, color: "text-emerald-400" },
              { label: "SG total", value: stats.sg.toLocaleString("es-CL"), icon: Package, color: "text-amber-400" },
            ].map((c) => {
              const Icon = c.icon;
              return (
                <div key={c.label} className="p-3.5 rounded-xl border border-white/5 bg-white/[0.02]">
                  <div className="flex items-center justify-between text-xs text-slate-400 font-semibold">
                    <span>{c.label}</span>
                    <Icon size={15} className={c.color} />
                  </div>
                  <div className="text-2xl font-bold text-slate-100 mt-1">{c.value}</div>
                </div>
              );
            })}
          </div>

          {/* Filtros */}
          <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3">
            <div className="flex-1 flex items-center px-4 py-2.5 rounded-xl border" style={{ background: "rgba(0,0,0,0.2)", borderColor: "rgba(255,255,255,0.1)" }}>
              <Search size={16} className="text-slate-500 mr-3 shrink-0" />
              <input
                type="text"
                placeholder="Buscar chofer, PPU o local..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="bg-transparent border-none text-sm focus:outline-none w-full text-slate-100"
              />
              {search && (
                <button onClick={() => setSearch("")} className="text-slate-500 hover:text-slate-300 ml-2"><X size={15} /></button>
              )}
            </div>

            <div className="flex items-center gap-2 px-3 py-2.5 rounded-xl border shrink-0" style={{ background: "rgba(0,0,0,0.2)", borderColor: "rgba(255,255,255,0.1)" }}>
              <User size={15} className="text-brand-400 shrink-0" />
              <select
                value={chofer}
                onChange={(e) => setChofer(e.target.value)}
                className="bg-transparent text-xs text-slate-200 focus:outline-none cursor-pointer max-w-[180px]"
              >
                <option value="all" className="bg-[#1e293b]">Todos los choferes</option>
                {choferes.map((c) => (
                  <option key={c} value={c} className="bg-[#1e293b]">{c}</option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl border shrink-0" style={{ background: "rgba(0,0,0,0.2)", borderColor: "rgba(255,255,255,0.1)" }}>
              <Calendar size={15} className="text-brand-400 shrink-0" />
              <span className="text-xs text-slate-400 font-medium">Desde:</span>
              <input type="date" value={fechaDesde} onChange={(e) => setFechaDesde(e.target.value)} className="bg-transparent text-xs text-slate-200 focus:outline-none cursor-pointer [color-scheme:dark]" />
            </div>
            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl border shrink-0" style={{ background: "rgba(0,0,0,0.2)", borderColor: "rgba(255,255,255,0.1)" }}>
              <Calendar size={15} className="text-brand-400 shrink-0" />
              <span className="text-xs text-slate-400 font-medium">Hasta:</span>
              <input type="date" value={fechaHasta} onChange={(e) => setFechaHasta(e.target.value)} className="bg-transparent text-xs text-slate-200 focus:outline-none cursor-pointer [color-scheme:dark]" />
            </div>

            {hasFilters && (
              <button
                onClick={() => { setSearch(""); setChofer("all"); setFechaDesde(""); setFechaHasta(""); }}
                className="px-3.5 py-2.5 rounded-xl text-xs font-semibold text-slate-400 hover:text-white hover:bg-white/5 border border-white/10 shrink-0 cursor-pointer"
              >
                Limpiar
              </button>
            )}
          </div>

          {error && (
            <div className="p-3 rounded-xl border border-red-500/30 bg-red-500/10 text-red-300 text-xs flex items-center gap-2">
              <AlertTriangle size={15} /> No se pudieron leer los datos: {error}
            </div>
          )}

          {/* Tabla */}
          <div className="rounded-xl border border-white/5 overflow-auto flex-1 min-h-[300px]" style={{ background: "rgba(255,255,255,0.01)" }}>
            <table className="w-full text-left text-xs whitespace-nowrap">
              <thead className="sticky top-0 z-10" style={{ background: "#14161b", color: "#94a3b8", textTransform: "uppercase", fontSize: 10, letterSpacing: "0.5px" }}>
                <tr>
                  <th className="px-3 py-3 font-semibold">Fecha</th>
                  <th className="px-3 py-3 font-semibold">Chofer</th>
                  <th className="px-3 py-3 font-semibold">PPU</th>
                  <th className="px-3 py-3 font-semibold">Local</th>
                  <th className="px-3 py-3 font-semibold">Turno</th>
                  {VUELTAS.map((n) => (
                    <React.Fragment key={n}>
                      <th className="px-2 py-3 font-semibold text-center">V{n}</th>
                      <th className="px-2 py-3 font-semibold text-center text-amber-400/80">SG{n}</th>
                    </React.Fragment>
                  ))}
                  <th className="px-3 py-3 font-semibold text-center text-emerald-400">Vueltas</th>
                  <th className="px-3 py-3 font-semibold text-center text-amber-400">Total SG</th>
                  <th className="px-3 py-3 font-semibold text-right sticky right-0 z-20 border-l border-white/10" style={{ background: "#14161b" }}>Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-slate-300">
                {loading ? (
                  <tr><td colSpan={5 + VUELTAS.length * 2 + 3} className="text-center py-12 text-slate-500">Cargando turnos GPS...</td></tr>
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={5 + VUELTAS.length * 2 + 3} className="text-center py-12 text-slate-500">
                      {rows.length === 0
                        ? "Aún no hay turnos con categoría GPS en la base de datos."
                        : "Ningún turno coincide con los filtros."}
                    </td>
                  </tr>
                ) : (
                  filtered.map((r) => (
                    <tr key={r.id} className="group hover:bg-white/[0.03] transition-colors">
                      <td className="px-3 py-2.5">{formatDate(r.fecha) || "—"}</td>
                      <td className="px-3 py-2.5 font-semibold text-slate-100 max-w-[200px] truncate" title={r.asignadoA}>{r.asignadoA || "—"}</td>
                      <td className="px-3 py-2.5 font-mono font-bold">
                        {r.patente || "—"}
                        {r.vehiculo && <span className="ml-1.5 text-[10px] font-sans font-semibold text-slate-400">{r.vehiculo}</span>}
                      </td>
                      <td className="px-3 py-2.5 max-w-[150px] truncate" title={r.local}>{r.local || "—"}</td>
                      <td className="px-3 py-2.5 text-slate-400">
                        {r.horaInicio || "—"} – {r.horaTermino || "—"}
                        <span className="ml-1.5 text-[10px] text-slate-500">({duracion(r.horaInicio, r.horaTermino)})</span>
                      </td>
                      {VUELTAS.map((n, i) => (
                        <React.Fragment key={n}>
                          <td className="px-2 py-2.5 text-center"><VBadge value={r.v[i]} /></td>
                          <td className="px-2 py-2.5 text-center text-amber-300/90">{r.sg[i] !== "" ? r.sg[i] : <span className="text-slate-600">—</span>}</td>
                        </React.Fragment>
                      ))}
                      <td className="px-3 py-2.5 text-center font-bold text-emerald-400">{r.vueltasCount}</td>
                      <td className="px-3 py-2.5 text-center font-bold text-amber-400">{r.sgTotal.toLocaleString("es-CL")}</td>
                      <td className="px-3 py-2.5 sticky right-0 border-l border-white/10 bg-[#0d0e11] group-hover:bg-[#15171d] transition-colors">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            onClick={() => openEdit(r)}
                            disabled={busyId === r.id}
                            title="Editar turno"
                            aria-label="Editar turno"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-blue-300 hover:bg-blue-500/15 disabled:opacity-40 cursor-pointer transition-colors"
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            onClick={() => handleDuplicate(r)}
                            disabled={busyId === r.id}
                            title="Duplicar turno"
                            aria-label="Duplicar turno"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-300 hover:bg-emerald-500/15 disabled:opacity-40 cursor-pointer transition-colors"
                          >
                            <Copy size={14} />
                          </button>
                          <button
                            onClick={() => handleDelete(r)}
                            disabled={busyId === r.id}
                            title="Eliminar turno"
                            aria-label="Eliminar turno"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/15 disabled:opacity-40 cursor-pointer transition-colors"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Pestaña 2: Mapa ── */}
      {tab === "mapa" && (
        <div className={`flex-1 flex flex-col min-h-0 ${fullscreen ? "fixed inset-0 z-[70] bg-[#0a0a0b] p-4" : "p-6"}`}>
          {/* Barra */}
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <div className="flex-1 min-w-[220px] text-xs text-slate-400 truncate">
              {panelUrl ? (
                <>Panel: <span className="text-slate-200 font-mono">{panelUrl}</span></>
              ) : (
                "Aún no has configurado la URL del panel GPS."
              )}
            </div>
            {panelUrl && !editingUrl && (
              <>
                <button onClick={() => setIframeKey((k) => k + 1)} className="px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 border border-white/10 bg-white/5 text-slate-200 hover:bg-white/10 cursor-pointer">
                  <RefreshCw size={14} /> Recargar
                </button>
                <a href={panelUrl} target="_blank" rel="noopener noreferrer" className="px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 border border-white/10 bg-white/5 text-slate-200 hover:bg-white/10">
                  <ExternalLink size={14} /> Abrir en pestaña nueva
                </a>
                <button onClick={() => setFullscreen((f) => !f)} className="px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 border border-white/10 bg-white/5 text-slate-200 hover:bg-white/10 cursor-pointer">
                  {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />} {fullscreen ? "Salir" : "Pantalla completa"}
                </button>
              </>
            )}
            {!editingUrl && (
              <button onClick={() => setEditingUrl(true)} className="px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 border border-white/10 bg-white/5 text-slate-200 hover:bg-white/10 cursor-pointer">
                <Link2 size={14} /> {panelUrl ? "Cambiar URL" : "Configurar URL"}
              </button>
            )}
          </div>

          {editingUrl && (
            <div className="mb-3 p-3 rounded-xl border border-white/10 bg-white/[0.03] flex flex-col sm:flex-row gap-2 sm:items-center">
              <input
                type="url"
                autoFocus
                value={urlDraft}
                onChange={(e) => setUrlDraft(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && saveUrl()}
                placeholder="https://tu-panel-gps.vercel.app"
                className="flex-1 px-3 py-2 rounded-lg border border-white/10 bg-black/30 text-sm text-slate-100 outline-none focus:border-[#ff5aac]"
              />
              <button onClick={saveUrl} className="px-4 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-2 text-white cursor-pointer" style={{ background: "linear-gradient(135deg, #ff5aac, #700ece)" }}>
                <Check size={14} /> Guardar
              </button>
              <button onClick={() => { setEditingUrl(false); setUrlDraft(panelUrl); }} className="px-3 py-2 rounded-lg text-xs font-semibold text-slate-400 hover:text-white border border-white/10 cursor-pointer">
                Cancelar
              </button>
            </div>
          )}

          {/* Iframe o estado vacío */}
          {panelUrl && isSafeHttpUrl(panelUrl) ? (
            <div className="flex-1 min-h-[520px] rounded-xl overflow-hidden border border-white/10 bg-black relative">
              <iframe
                key={iframeKey}
                src={panelUrl}
                title="Mapa GPS en Vivo"
                className="absolute inset-0 w-full h-full border-0"
                allow="geolocation; fullscreen"
                referrerPolicy="no-referrer-when-downgrade"
                sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
              />
            </div>
          ) : (
            <div className="flex-1 min-h-[360px] rounded-xl border border-dashed border-white/10 flex flex-col items-center justify-center text-center p-8 bg-white/[0.02]">
              <MapIcon size={40} className="text-slate-600 mb-3" />
              <h3 className="text-lg font-semibold text-slate-200">Mapa GPS en Vivo</h3>
              <p className="text-sm text-slate-400 mt-1 max-w-md">
                Configura la URL de tu panel GPS en Vercel para verlo aquí incrustado.
              </p>
              <button onClick={() => setEditingUrl(true)} className="mt-4 px-4 py-2 rounded-lg text-xs font-bold text-white flex items-center gap-2 cursor-pointer" style={{ background: "linear-gradient(135deg, #ff5aac, #700ece)" }}>
                <Link2 size={14} /> Configurar URL
              </button>
            </div>
          )}

          {panelUrl && (
            <p className="text-[11px] text-slate-500 mt-2">
              Si el panel aparece en blanco, es porque bloquea ser incrustado (cabecera <code>X-Frame-Options</code> / <code>frame-ancestors</code>); usa «Abrir en pestaña nueva».
            </p>
          )}
        </div>
      )}

      {/* ── Modal editar (también se abre al duplicar para ajustar la copia) ── */}
      {editing && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4" style={{ background: "rgba(0,0,0,0.75)", backdropFilter: "blur(4px)" }}>
          <div className="w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-2xl shadow-2xl" style={{ background: "#1b1e24", border: "1px solid rgba(255,255,255,0.08)" }}>
            <div className="flex items-center justify-between p-5 border-b border-white/10">
              <div>
                <h3 className="text-lg font-bold text-slate-100">
                  {isDuplicatedCopy ? "Turno duplicado — Editar copia" : "Editar turno GPS"}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Los cambios se guardan en la base de datos y se reflejan al instante.
                </p>
              </div>
              <button onClick={closeModal} className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-white/5 cursor-pointer">
                <X size={20} />
              </button>
            </div>

            <div className="p-5 space-y-5">
              {isDuplicatedCopy && (
                <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 text-xs flex items-center gap-2">
                  <CheckCircle2 size={15} className="shrink-0" />
                  <span>Se creó una copia exacta del turno. Ajusta los campos que necesites (por ejemplo la fecha o chofer) o cierra para dejarla igual.</span>
                </div>
              )}

              {saveError && (
                <div className="p-3 rounded-xl border border-red-500/30 bg-red-500/10 text-red-300 text-xs flex items-center gap-2">
                  <AlertTriangle size={15} className="shrink-0" />
                  <span>{saveError}</span>
                </div>
              )}

              <datalist id="gps-choferes">{allChoferNames.map((c) => <option key={c} value={c} />)}</datalist>
              <datalist id="gps-ppus">{allPatentes.map((p) => <option key={p} value={p} />)}</datalist>
              <datalist id="gps-locales">{allLocales.map((l) => <option key={l} value={l} />)}</datalist>

              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1.5 text-slate-400">
                    Fecha {form.fecha && <span className="font-mono text-slate-500 ml-1">({formatDate(form.fecha)})</span>}
                  </label>
                  <input
                    type="date"
                    value={form.fecha}
                    onChange={(e) => setForm({ ...form, fecha: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-white/10 bg-black/20 text-sm text-slate-200 outline-none focus:border-[#ff5aac] [color-scheme:dark]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1.5 text-slate-400">Chofer</label>
                  <input
                    type="text"
                    list="gps-choferes"
                    value={form.asignadoA}
                    onChange={(e) => handleChoferChange(e.target.value)}
                    placeholder="Nombre del chofer"
                    className="w-full px-3 py-2 rounded-lg border border-white/10 bg-black/20 text-sm text-slate-200 outline-none focus:border-[#ff5aac]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1.5 text-slate-400">PPU</label>
                  <input
                    type="text"
                    list="gps-ppus"
                    value={form.patente}
                    onChange={(e) => handlePatenteChange(e.target.value)}
                    placeholder="Ej: ABCD12"
                    className="w-full px-3 py-2 rounded-lg border border-white/10 bg-black/20 text-sm font-mono uppercase text-slate-200 outline-none focus:border-[#ff5aac]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1.5 text-slate-400">Vehículo</label>
                  <select
                    value={form.vehiculo}
                    onChange={(e) => setForm({ ...form, vehiculo: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-white/10 bg-[#0f172a] text-sm text-slate-200 outline-none focus:border-[#ff5aac] cursor-pointer"
                  >
                    <option value="">Seleccionar...</option>
                    <option value="Furgón">Furgón</option>
                    <option value="Camión">Camión</option>
                    {form.vehiculo && !["Furgón", "Camión"].includes(form.vehiculo) && <option value={form.vehiculo}>{form.vehiculo}</option>}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1.5 text-slate-400">Local</label>
                  <input
                    type="text"
                    list="gps-locales"
                    value={form.local}
                    onChange={(e) => setForm({ ...form, local: e.target.value })}
                    placeholder="Seleccionar o escribir..."
                    className="w-full px-3 py-2 rounded-lg border border-white/10 bg-black/20 text-sm text-slate-200 outline-none focus:border-[#ff5aac]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-semibold mb-1.5 text-slate-400">Inicio</label>
                    <input
                      type="time"
                      value={form.horaInicio}
                      onChange={(e) => setForm({ ...form, horaInicio: e.target.value })}
                      className="w-full px-2.5 py-2 rounded-lg border border-white/10 bg-black/20 text-sm text-slate-200 outline-none focus:border-[#ff5aac] [color-scheme:dark]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1.5 text-slate-400">Término</label>
                    <input
                      type="time"
                      value={form.horaTermino}
                      onChange={(e) => setForm({ ...form, horaTermino: e.target.value })}
                      className="w-full px-2.5 py-2 rounded-lg border border-white/10 bg-black/20 text-sm text-slate-200 outline-none focus:border-[#ff5aac] [color-scheme:dark]"
                    />
                  </div>
                </div>
              </div>

              <div className="p-4 rounded-xl border border-white/5 bg-white/[0.02]">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Vueltas y SG</span>
                  <div className="flex items-center gap-3 text-[11px] text-slate-400">
                    <span>Duración: <strong className="text-slate-200">{duracion(form.horaInicio, form.horaTermino)}</strong></span>
                    <span>Vueltas: <strong className="text-emerald-400">{modalVueltasCount}</strong></span>
                    <span>Total SG: <strong className="text-amber-400">{modalSgTotal.toLocaleString("es-CL")}</strong></span>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
                  {VUELTAS.map((n) => (
                    <div key={n} className="space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-300">V{n}</label>
                      <select
                        value={form[`v${n}`]}
                        onChange={(e) => setForm({ ...form, [`v${n}`]: e.target.value })}
                        className="w-full px-2 py-1.5 rounded-lg border border-white/10 bg-[#0f172a] text-xs text-slate-200 outline-none focus:border-[#ff5aac] cursor-pointer"
                      >
                        <option value="">—</option>
                        <option value="OK">OK</option>
                        <option value="NO">NO</option>
                        {form[`v${n}`] && !["OK", "NO"].includes(form[`v${n}`]) && <option value={form[`v${n}`]}>{form[`v${n}`]}</option>}
                      </select>
                      <label className="block text-xs font-semibold text-amber-400/90">SG{n}</label>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={form[`sg${n}`]}
                        onChange={(e) => setForm({ ...form, [`sg${n}`]: e.target.value })}
                        className="w-full px-2 py-1.5 rounded-lg border border-white/10 bg-black/20 text-xs text-slate-200 outline-none focus:border-[#ff5aac]"
                        placeholder="0"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-3 p-5 border-t border-white/10 bg-black/20">
              <button onClick={closeModal} className="px-4 py-2 rounded-lg text-sm font-medium text-slate-400 hover:text-slate-200 cursor-pointer">
                {isDuplicatedCopy ? "Cerrar (dejar copia así)" : "Cancelar"}
              </button>
              <button
                onClick={handleSave}
                disabled={saving}
                className="px-5 py-2 rounded-lg text-sm font-bold text-white flex items-center gap-2 disabled:opacity-60 cursor-pointer"
                style={{ background: "linear-gradient(135deg, #ff5aac, #700ece)" }}
              >
                <Save size={15} /> {saving ? "Guardando..." : "Guardar cambios"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
