'use client';

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { MapPoint, Prospect } from '@/lib/sales-prospects';

type Props = {
  location: MapPoint;
  searchedArea: (MapPoint & { radius: number }) | null;
  prospects: Prospect[];
  selectedId: string | null;
  onCenterChange: (point: MapPoint) => void;
  onSelect: (prospect: Prospect) => void;
};

export default function ProspectMap({ location, searchedArea, prospects, selectedId, onCenterChange, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const markers = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!container.current) return;
    const instance = L.map(container.current, { scrollWheelZoom: false, minZoom: 3, maxZoom: 19 });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
    }).addTo(instance);
    const updateCenter = () => {
      const { lat, lng } = instance.wrapLatLng(instance.getCenter());
      onCenterChange({ lat, lng });
    };
    instance.on('moveend', updateCenter);
    map.current = instance;
    markers.current = L.layerGroup().addTo(instance);
    const resize = new ResizeObserver(() => instance.invalidateSize({ pan: false }));
    resize.observe(container.current);
    return () => {
      resize.disconnect();
      instance.remove();
      map.current = null;
      markers.current = null;
    };
  }, [onCenterChange]);

  useEffect(() => {
    map.current?.setView([location.lat, location.lng], 12);
  }, [location]);

  useEffect(() => {
    const instance = map.current;
    if (!instance || !searchedArea) return;
    const circle = L.circle([searchedArea.lat, searchedArea.lng], {
      radius: searchedArea.radius * 1609.344, color: '#2563eb', weight: 2, fillOpacity: 0.07, interactive: false,
    }).addTo(instance);
    instance.fitBounds(circle.getBounds(), { padding: [16, 16], maxZoom: 15, animate: false });
    return () => { circle.remove(); };
  }, [searchedArea]);

  useEffect(() => {
    const layer = markers.current;
    if (!layer) return;
    layer.clearLayers();
    for (const prospect of prospects) {
      const selected = prospect.id === selectedId;
      const name = document.createElement('span');
      name.textContent = prospect.name;
      const marker = L.circleMarker([prospect.lat, prospect.lng], {
        radius: selected ? 10 : 7,
        color: '#fff', fillColor: selected ? '#b91c1c' : '#1d4ed8', weight: 2, fillOpacity: 1,
      }).bindTooltip(name).on('click', () => onSelect(prospect)).addTo(layer);
      if (selected) marker.bringToFront();
    }
  }, [prospects, selectedId, onSelect]);

  return (
    <div className="relative isolate min-w-0 overflow-hidden rounded-xl border border-border-main bg-bg-tertiary">
      <div ref={container} role="region" aria-label="Business map" className="h-[360px] w-full lg:h-[550px]" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-[450] grid place-items-center">
        <div className="h-5 w-5 rounded-full border-2 border-black ring-2 ring-white" />
      </div>
    </div>
  );
}
