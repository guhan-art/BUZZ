/**
 * Web implementation of the react-native-maps API used by this app.
 *
 * react-native-maps is native-only, so on web we render a real interactive map
 * with Leaflet + OpenStreetMap tiles (no API key required) inside a sandboxed
 * iframe. <Marker> and <Polyline> keep the exact same JSX API as the native
 * version: they register themselves with the nearest <MapView> through context,
 * which means they also work when wrapped in your own components.
 *
 * Note: Leaflet is loaded from the unpkg CDN and tiles from tile.openstreetmap.org,
 * so the browser needs internet access to those hosts.
 */
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

/* ---------- Types ---------- */

export interface Region {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}

interface MapViewProps {
  style?: any;
  region?: Region;
  initialRegion?: Region;
  showsUserLocation?: boolean;
  children?: React.ReactNode;
  [key: string]: any;
}

interface MarkerProps {
  coordinate: { latitude: number; longitude: number };
  title?: string;
  description?: string;
  pinColor?: string;
  children?: React.ReactNode;
  [key: string]: any;
}

interface PolylineProps {
  coordinates: { latitude: number; longitude: number }[];
  strokeColor?: string;
  strokeWidth?: number;
  [key: string]: any;
}

type MarkerItem = {
  kind: "marker";
  lat: number;
  lng: number;
  title: string;
  description: string;
  color: string;
  custom: boolean;
};

type PolylineItem = {
  kind: "polyline";
  points: [number, number][];
  color: string;
  weight: number;
};

type MapItem = MarkerItem | PolylineItem;

type Registry = {
  upsert: (id: string, item: MapItem) => void;
  remove: (id: string) => void;
};

const MapRegistryContext = createContext<Registry | null>(null);

/* ---------- Constants ---------- */

export const PROVIDER_GOOGLE = "google" as const;

const LEAFLET_CSS = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
const LEAFLET_JS = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";

/** Runs inside the iframe. Receives {region, items, user} via postMessage. */
const IFRAME_HTML = `<!doctype html>
<html><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<link rel="stylesheet" href="${LEAFLET_CSS}" />
<style>
  html, body, #map { height: 100%; margin: 0; background: #e8f0fe; }
  .bus-pin { background: #E99B16; border: 2px solid #fff; border-radius: 50%;
    width: 30px; height: 30px; display: flex; align-items: center; justify-content: center;
    font-size: 16px; box-shadow: 0 2px 8px rgba(0,0,0,.4); }
  .map-error { font: 14px system-ui, sans-serif; color: #444; padding: 24px; text-align: center; }
</style>
</head><body>
<div id="map"></div>
<script src="${LEAFLET_JS}"></script>
<script>
(function () {
  if (typeof L === "undefined") {
    document.getElementById("map").innerHTML =
      '<div class="map-error">Map could not be loaded. Check your internet connection.</div>';
    return;
  }
  var map = L.map("map", { zoomControl: true }).setView([13.0827, 80.2707], 12);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap contributors"
  }).addTo(map);

  var layer = L.layerGroup().addTo(map);
  var userLayer = L.layerGroup().addTo(map);
  var lastCenterKey = "";

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function zoomFor(delta) {
    if (!delta || delta <= 0) return 13;
    var z = Math.round(Math.log(360 / delta) / Math.LN2);
    return Math.max(3, Math.min(18, z));
  }

  function drawUser(u) {
    userLayer.clearLayers();
    if (!u) return;
    L.circleMarker([u.lat, u.lng], {
      radius: 8, color: "#fff", weight: 3, fillColor: "#2C77F4", fillOpacity: 1
    }).bindPopup("You are here").addTo(userLayer);
  }

  window.addEventListener("message", function (e) {
    if (e.source !== window.parent) return;
    var d = e.data;
    if (!d || d.type !== "buzz-map") return;

    layer.clearLayers();
    (d.items || []).forEach(function (it) {
      if (it.kind === "polyline") {
        L.polyline(it.points, { color: it.color, weight: it.weight }).addTo(layer);
      } else if (it.kind === "marker") {
        var m = it.custom
          ? L.marker([it.lat, it.lng], {
              icon: L.divIcon({ className: "", html: '<div class="bus-pin">\\uD83D\\uDE8C</div>', iconSize: [30, 30], iconAnchor: [15, 15] })
            })
          : L.circleMarker([it.lat, it.lng], {
              radius: 7, color: "#fff", weight: 2, fillColor: it.color, fillOpacity: 1
            });
        var html = "";
        if (it.title) html += "<b>" + esc(it.title) + "</b>";
        if (it.description) html += (html ? "<br/>" : "") + esc(it.description);
        if (html) m.bindPopup(html);
        m.addTo(layer);
      }
    });

    if (d.region) {
      var key = d.region.latitude + "," + d.region.longitude + "," + d.region.latitudeDelta;
      if (key !== lastCenterKey) {
        lastCenterKey = key;
        map.setView([d.region.latitude, d.region.longitude], zoomFor(d.region.latitudeDelta), { animate: true });
      }
    }
    drawUser(d.user);
  });

  window.parent.postMessage({ type: "buzz-map-ready" }, "*");
})();
</script>
</body></html>`;

/* ---------- Components ---------- */

export function MapView({
  style,
  region,
  initialRegion,
  showsUserLocation,
  children,
}: MapViewProps) {
  const [items, setItems] = useState<Record<string, MapItem>>({});
  const iframeRef = useRef<any>(null);
  const [loaded, setLoaded] = useState(false);
  const [userPos, setUserPos] = useState<{ lat: number; lng: number } | null>(null);

  // Read the viewer's position here (not inside the sandboxed iframe) so the
  // browser permission prompt works reliably.
  useEffect(() => {
    if (!showsUserLocation || typeof navigator === "undefined" || !navigator.geolocation) {
      return;
    }
    let cancelled = false;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!cancelled) setUserPos({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      () => {},
      { maximumAge: 60000, timeout: 10000 },
    );
    return () => {
      cancelled = true;
    };
  }, [showsUserLocation]);

  const registry = useMemo<Registry>(
    () => ({
      upsert: (id, item) =>
        setItems((cur) => {
          const prev = cur[id];
          if (prev && JSON.stringify(prev) === JSON.stringify(item)) return cur;
          return { ...cur, [id]: item };
        }),
      remove: (id) =>
        setItems((cur) => {
          if (!(id in cur)) return cur;
          const next = { ...cur };
          delete next[id];
          return next;
        }),
    }),
    [],
  );

  const effectiveRegion = region ?? initialRegion;

  // Push the latest state into the iframe whenever anything changes.
  useEffect(() => {
    if (!loaded) return;
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(
      {
        type: "buzz-map",
        region: effectiveRegion
          ? {
              latitude: effectiveRegion.latitude,
              longitude: effectiveRegion.longitude,
              latitudeDelta: effectiveRegion.latitudeDelta,
            }
          : null,
        items: Object.values(items),
        user: showsUserLocation ? userPos : null,
      },
      "*",
    );
  }, [
    loaded,
    items,
    showsUserLocation,
    userPos,
    effectiveRegion?.latitude,
    effectiveRegion?.longitude,
    effectiveRegion?.latitudeDelta,
  ]);

  // The iframe announces when Leaflet is ready (also covers CDN being slow).
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (
        e.source === iframeRef.current?.contentWindow &&
        e.data?.type === "buzz-map-ready"
      ) {
        setLoaded(true);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  return (
    <MapRegistryContext.Provider value={registry}>
      <div
        style={{
          position: "relative",
          overflow: "hidden",
          borderRadius: 16,
          minHeight: 200,
          ...(flattenStyle(style) as any),
        }}
      >
        {React.createElement("iframe", {
          ref: iframeRef,
          title: "Live bus map",
          srcDoc: IFRAME_HTML,
          // allow-scripts only: the frame stays isolated from the app's origin.
          sandbox: "allow-scripts",
          style: { width: "100%", height: "100%", border: 0, position: "absolute", inset: 0 },
        })}
      </div>
      {/* Children render nothing visible; they register markers via context. */}
      {children}
    </MapRegistryContext.Provider>
  );
}

/** Marker registers itself with the surrounding MapView. */
export function Marker({ coordinate, title, description, pinColor, children }: MarkerProps) {
  const registry = useContext(MapRegistryContext);
  const id = useRef(`m-${Math.random().toString(36).slice(2)}`).current;
  const custom = children != null;

  const lat = coordinate?.latitude;
  const lng = coordinate?.longitude;

  useEffect(() => {
    if (!registry || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
    registry.upsert(id, {
      kind: "marker",
      lat,
      lng,
      title: title ?? "",
      description: description ?? "",
      color: pinColor ?? "#2C77F4",
      custom,
    });
  }, [registry, id, lat, lng, title, description, pinColor, custom]);

  useEffect(() => {
    return () => registry?.remove(id);
  }, [registry, id]);

  return null;
}

/** Polyline registers itself with the surrounding MapView. */
export function Polyline({ coordinates, strokeColor, strokeWidth }: PolylineProps) {
  const registry = useContext(MapRegistryContext);
  const id = useRef(`p-${Math.random().toString(36).slice(2)}`).current;

  const pointsKey = JSON.stringify(
    (coordinates ?? []).map((c) => [c.latitude, c.longitude]),
  );

  const upsert = useCallback(() => {
    const points = JSON.parse(pointsKey) as [number, number][];
    registry?.upsert(id, {
      kind: "polyline",
      points: points.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b)),
      color: strokeColor ?? "#E99B16",
      weight: strokeWidth ?? 4,
    });
  }, [registry, id, pointsKey, strokeColor, strokeWidth]);

  useEffect(() => {
    upsert();
  }, [upsert]);

  useEffect(() => {
    return () => registry?.remove(id);
  }, [registry, id]);

  return null;
}

/* ---------- Helpers ---------- */

/** react-native styles can be arrays / registered numbers; flatten to a plain object for the <div>. */
function flattenStyle(style: any): Record<string, any> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return style.reduce((acc, s) => ({ ...acc, ...flattenStyle(s) }), {});
  }
  if (typeof style === "object") return style;
  return {};
}
