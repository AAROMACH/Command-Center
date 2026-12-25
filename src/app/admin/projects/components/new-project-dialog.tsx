'use client';
import { ProjectWindowEditor } from '@/components/project-window-editor';
import { projectScheduleFromWindows, validateProjectWindows, type ProjectScheduleWindow } from '@/lib/project-schedule';

import { ClientField, SiteAddressField, clientByName, useClientDirectory } from '@/components/client-fields';
import { IntakeExtract } from '@/components/intake-extract';
import { routeToProject } from '@/lib/intake-extract';
import { PolishWriting } from '@/components/polish-writing';
import { useState, useEffect, useRef, useMemo } from 'react';
import { isClient } from '@/lib/permissions';
import { 
  Dialog, 
  DialogContent, 
  DialogHeader, 
  DialogTitle, 
  DialogDescription, 
  DialogFooter 
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { 
  Select, 
  SelectContent, 
  SelectItem, 
  SelectTrigger, 
  SelectValue 
} from '@/components/ui/select';
import { Building2, MapPin, Calendar, Briefcase, Check, Phone, User, SearchCode, X, Search, Users, Navigation } from 'lucide-react';
import type { Project, Technician } from '@/lib/types';
import { useToast } from '@/hooks/use-toast';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import { ID_PREFIXES } from '@/lib/constants';
import { createDocId } from '@/lib/generateId';
import { useDirectory } from '@/hooks/use-directory';
import { useBusy } from '@/hooks/use-busy';

declare global {
  interface Window {
    google: any;
    gm_authFailure?: () => void;
  }
}

const MAPS_API_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "";

type NewProjectDialogProps = {
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  /** Return false when the save failed: the form stays open with what was typed. */
  onSave: (project: Project) => void | boolean | Promise<void | boolean>;
};

export function NewProjectDialog({ isOpen, setIsOpen, onSave }: NewProjectDialogProps) {
  // Live user records (was the demo list in lib/data).
  // Admins get full user records; a Project Manager (tech portal) gets the
  // directory (names, roles, company) — enough to pick the client.
  const technicians = useDirectory();
  const [windows, setWindows] = useState<ProjectScheduleWindow[]>([]);
  const [formData, setFormData] = useState<Partial<Project>>({
    name: '',
    client: '',
    location: '',
    status: 'active',
    startDate: new Date().toISOString().split('T')[0],
    estimatedDuration: '4 weeks',
    scope: '',
    projectBudget: 0,
    estimatedHours: 0,
    onsiteContactName: '',
    onsiteContactPhone: '',
  });

  const [isRegistryOpen, setIsRegistryOpen] = useState(false);
  const [isSiteRegistryOpen, setIsSiteRegistryOpen] = useState(false);
  const [registrySearch, setRegistrySearch] = useState("");
  const addressInputRef = useRef<HTMLInputElement>(null);
  const dir = useClientDirectory();
  const { toast } = useToast();

  useEffect(() => {
    if (!isOpen) return;

    // Defensive Protocol: Handle referer or activation failures from Google Maps
    window.gm_authFailure = () => {
      console.warn("Google Maps could not load.");
      toast({
        variant: "destructive",
        title: "Google Maps unavailable",
        description: "Address lookup is off on this site. Type the address manually.",
      });
    };

    const scriptId = 'google-maps-places-script';
    
    const initAutocomplete = () => {
      if (!addressInputRef.current || !window.google || !window.google.maps || !window.google.maps.places) return;
      try {
        const autocomplete = new window.google.maps.places.Autocomplete(addressInputRef.current, {
          componentRestrictions: { country: "us" },
          fields: ["formatted_address", "geometry"],
          types: ["address"],
        });
        autocomplete.addListener("place_changed", () => {
          const place = autocomplete.getPlace();
          if (place.formatted_address) {
            setFormData(prev => ({ ...prev, location: place.formatted_address }));
          }
        });
      } catch (e) {
        console.warn("Places autocomplete unavailable.");
      }
    };

    if (MAPS_API_KEY && !window.google && !document.getElementById(scriptId)) {
      const script = document.createElement('script');
      script.id = scriptId;
      script.src = `https://maps.googleapis.com/maps/api/js?key=${MAPS_API_KEY}&libraries=places`;
      script.async = true;
      script.onload = initAutocomplete;
      script.onerror = () => {
        console.error("Maps script failed to load.");
      };
      document.head.appendChild(script);
    } else if (window.google) {
      initAutocomplete();
    }
  }, [isOpen, toast]);

  const resolveAddress = () => {
    if (!formData.location || !window.google || !window.google.maps || !window.google.maps.places) return;
    
    try {
      const service = new window.google.maps.places.PlacesService(document.createElement('div'));
      const request = {
        query: formData.location,
        fields: ['formatted_address', 'geometry'],
      };

      service.findPlaceFromQuery(request, (results: any, status: any) => {
        if (status === window.google.maps.places.PlacesServiceStatus.OK && results && results[0]) {
          const place = results[0];
          setFormData(prev => ({ ...prev, location: place.formatted_address }));
          toast({
            title: "Address verified",
            description: `Location set to ${place.formatted_address}`,
          });
        } else {
          toast({
            variant: "destructive",
            title: "Address not found",
            description: "Google could not find that address. Check it and try again.",
          });
        }
      });
    } catch (e) {
      console.error("Places lookup failed:", e);
    }
  };

  const clients = useMemo(() => {
    return technicians.filter(t => 
        isClient(t) || t.clientCompany
    );
  }, [technicians]);

  const selectedClient = useMemo(() => {
    return clients.find(c => (c.clientCompany || c.name) === formData.client);
  }, [formData.client, clients]);

  const filteredRegistry = useMemo(() => {
    return clients.filter(c => 
        (c.clientCompany || '').toLowerCase().includes(registrySearch.toLowerCase()) ||
        (c.name || '').toLowerCase().includes(registrySearch.toLowerCase()) ||
        c.id.toLowerCase().includes(registrySearch.toLowerCase())
    );
  }, [registrySearch, clients]);

  const selectClientFromRegistry = (client: Technician) => {
    const name = client.clientCompany || client.name;
    setFormData(prev => ({
        ...prev,
        client: name,
        location: '' 
    }));
    setIsRegistryOpen(false);
    toast({
        title: "Client selected",
        description: `${name} is the client for this project.`,
    });
  };

  const selectSiteFromRegistry = (site: { name: string, location: string }) => {
    setFormData(prev => ({ ...prev, location: site.location }));
    setIsSiteRegistryOpen(false);
    toast({
        title: "Site selected",
        description: `Location set to ${site.name}.`,
    });
  };

  const { busy, run } = useBusy();
  const handleSave = () => run(async () => {
    if (!formData.name || !formData.client || !formData.location) {
      toast({ variant: 'destructive', title: 'Missing details', description: `Still needed: ${[!formData.name && 'project name', !formData.client && 'client', !formData.location && 'location'].filter(Boolean).join(', ')}.` });
      return;
    }

    try {
    const validation = validateProjectWindows(windows, []);
    if (validation) { toast({ title: 'Invalid schedule', description: validation, variant: 'destructive' }); return; }
    const id = await createDocId(ID_PREFIXES.PROJECT);
    const newProject: Project = {
      ...formData as Project,
      id,
      assignedTechnicianIds: [],
      team: [],
      ...(windows.length ? { projectSchedule: projectScheduleFromWindows(windows, []) } : {}),
      phases: [],
      siteHazardNotes: [],
      actualBudget: 0,
      actualHours: 0,
      // Link the client account too, so the client portal finds the project
      // even if the company name is later edited on either side.
      ...(selectedClient && isClient(selectedClient) ? { clientId: selectedClient.id }
        : clientByName(dir.clients, formData.client) ? { clientId: clientByName(dir.clients, formData.client)!.id } : {}),
    } as Project;

    if ((await onSave(newProject)) === false) return;
    setWindows([]);
    setIsOpen(false);
    setFormData({
      name: '',
      client: '',
      location: '',
      status: 'active',
      startDate: new Date().toISOString().split('T')[0],
      estimatedDuration: '4 weeks',
      scope: '',
      projectBudget: 0,
      estimatedHours: 0,
      onsiteContactName: '',
      onsiteContactPhone: '',
    });
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Save failed', description: e.message });
    }
  });

  return (
    <>
        <Dialog open={isOpen} onOpenChange={setIsOpen}>
          <DialogContent keepInput 
            className="sm:max-w-[650px] bg-bg-elevated border-border-default max-h-[90vh] overflow-y-auto p-0 shadow-2xl text-left"
            onPointerDownOutside={(e) => {
              if (e.target instanceof Element && e.target.closest('.pac-container')) {
                e.preventDefault();
              }
            }}
          >
            <DialogHeader className="p-6 pb-2 text-left">
              <div className="flex items-center gap-2 mb-1 text-left">
                <Building2 className="text-brand-red h-5 w-5" />
                <DialogTitle className="text-lg font-bold text-text-primary">New project</DialogTitle>
              </div>
              <DialogDescription className="text-xs font-bold text-text-muted text-left">Set up the client, site and dates. You can add phases and staff next.</DialogDescription>
            </DialogHeader>

            <div className="space-y-6 px-6 py-4 text-left">
              <IntakeExtract
                kind="project"
                onApplyAll={result => setFormData(prev => ({
                  ...prev,
                  ...routeToProject(result),
                }))}
              />

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Project Name</Label>
                  <Input 
                    placeholder="e.g., Downtown Fiber Overhaul" 
                    value={formData.name}
                    onChange={e => setFormData({...formData, name: e.target.value})}
                    className="bg-bg-primary border-border-sub h-10 text-xs font-bold"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Client Entity</Label>
                  <ClientField value={formData.client || ''} clients={dir.clients}
                      className="bg-bg-primary border-border-sub h-10 text-xs font-bold tracking-wide focus:border-brand-red transition-all"
                      onChange={(name, c) => setFormData(prev => ({ ...prev, client: name, ...(c && c.company !== prev.client ? { location: '' } : {}) }))} />
                </div>
              </div>

              <div className="space-y-2">
                <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Site address</Label>
                <div className="space-y-1.5">
                    <div className="relative group">
                        <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-muted" />
                        <SiteAddressField ref={addressInputRef} value={formData.location || ''} sites={dir.sites}
                            clientId={clientByName(dir.clients, formData.client)?.id}
                            onChange={addr => setFormData(prev => ({ ...prev, location: addr }))}
                            className="bg-bg-primary pl-10 pr-10 h-10 text-xs border-border-sub focus:border-brand-red transition-all" />
                        {formData.location && (
                            <button 
                                onClick={resolveAddress}
                                type="button"
                                className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted hover:text-brand-red transition-colors"
                                title="Verify address"
                            >
                                <SearchCode size={14} />
                            </button>
                        )}
                    </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">On-Site Contact Name</Label>
                  <div className="relative">
                      <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-muted" />
                      <Input 
                        placeholder="Contact Name" 
                        value={formData.onsiteContactName}
                        onChange={e => setFormData({...formData, onsiteContactName: e.target.value})}
                        className="bg-bg-primary pl-10 h-10 text-xs"
                      />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">On-Site Contact Phone</Label>
                  <div className="relative">
                      <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-muted" />
                      <Input 
                        type="tel"
                        inputMode="tel"
                        placeholder="Phone Number" 
                        value={formData.onsiteContactPhone}
                        onChange={e => setFormData({...formData, onsiteContactPhone: e.target.value})}
                        className="bg-bg-primary pl-10 h-10 text-xs"
                      />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Start Date</Label>
                  <Input 
                    type="date"
                    value={formData.startDate}
                    onChange={e => setFormData({...formData, startDate: e.target.value})}
                    className="bg-bg-primary h-10 text-xs"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Estimated Duration</Label>
                  <Input 
                    placeholder="e.g., 6 months" 
                    value={formData.estimatedDuration}
                    onChange={e => setFormData({...formData, estimatedDuration: e.target.value})}
                    className="bg-bg-primary h-10 text-xs"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-border-main p-3 space-y-2">
                <p className="text-xs font-semibold">Scheduled project windows (optional)</p>
                <ProjectWindowEditor windows={windows} crew={[]} nameOf={id => id} onChange={setWindows}/>
                <p className="text-xs text-text-muted">Separate from the project start date. Choose crew for each round once the project is created.</p>
              </div>
              <div className="space-y-2">
                <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Scope of work</Label>
                <Textarea 
                    placeholder="Define primary objectives and technical requirements..." 
                    value={formData.scope}
                    onChange={e => setFormData({...formData, scope: e.target.value})}
                    className="bg-bg-primary h-24 text-xs font-medium"
                />
                <PolishWriting
                  kind="project"
                  title={formData.name || ''}
                  scope={formData.scope || ''}
                  context={{ clientName: formData.client, location: formData.location }}
                  onApply={patch => setFormData(prev => ({
                    ...prev,
                    ...(patch.title !== undefined ? { name: patch.title } : {}),
                    ...(patch.scope !== undefined ? { scope: patch.scope } : {}),
                  }))}
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Project Budget ($)</Label>
                  <Input 
                    type="number"
                    value={formData.projectBudget}
                    onChange={e => setFormData({...formData, projectBudget: parseFloat(e.target.value) || 0})}
                    className="bg-bg-primary font-mono h-10 text-sm"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-[10px] font-bold uppercase tracking-wider text-text-muted">Allocated Hours</Label>
                  <Input 
                    type="number"
                    value={formData.estimatedHours}
                    onChange={e => setFormData({...formData, estimatedHours: parseFloat(e.target.value) || 0})}
                    className="bg-bg-primary font-mono h-10 text-sm"
                  />
                </div>
              </div>
            </div>

            <DialogFooter className="bg-bg-tertiary/30 -mx-6 -mb-6 p-6 border-t border-border-default mt-4">
              <Button variant="outline" onClick={() => setIsOpen(false)} className="h-10 px-8 uppercase font-bold text-[10px] tracking-wider">Cancel</Button>
              <Button onClick={handleSave} disabled={busy} className="h-10 px-10 uppercase font-bold text-[10px] tracking-wider bg-brand-red hover:bg-brand-red-hover">
                <Check size={16} className="mr-2" />
                {busy ? 'Saving…' : 'Create project'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* CLIENT REGISTRY POPUP */}
        <Dialog open={isRegistryOpen} onOpenChange={setIsRegistryOpen}>
            <DialogContent className="sm:max-w-[500px] bg-bg-elevated border-border-default p-0 flex flex-col max-h-[80vh] shadow-2xl">
                <DialogHeader className="p-6 pb-2 text-left">
                    <div className="flex items-center gap-2 mb-1">
                        <Users className="text-brand-red h-5 w-5" />
                        <DialogTitle className="text-lg font-bold text-text-primary text-left">Select client</DialogTitle>
                    </div>
                    <DialogDescription className="text-xs text-left">Select existing client to link to this project folder.</DialogDescription>
                </DialogHeader>
                <div className="px-6 py-2">
                    <div className="relative">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-text-muted" />
                        <Input 
                            placeholder="Search clients by name or ID…" 
                            value={registrySearch}
                            onChange={(e) => setRegistrySearch(e.target.value)}
                            className="bg-bg-primary h-10 pl-10 text-xs font-bold"
                        />
                    </div>
                </div>
                <ScrollArea className="flex-1 px-6 py-4 text-left">
                    <div className="space-y-1">
                        {filteredRegistry.map(client => (
                            <button
                                key={client.id}
                                type="button"
                                onClick={() => selectClientFromRegistry(client)}
                                className="w-full flex items-center gap-3 p-3 rounded hover:bg-bg-tertiary transition-colors text-left group active:bg-brand-red-dim border border-transparent hover:border-border-sub"
                            >
                                <div className="p-1.5 bg-bg-secondary rounded border border-border-sub text-text-muted group-hover:text-brand-red transition-colors">
                                    <Building2 size={16} />
                                </div>
                                <div className="flex-1 overflow-hidden">
                                    <p className="text-xs font-bold text-text-primary truncate">{client.clientCompany || client.name}</p>
                                    {client.businessType && (
                                        <p className="text-[10px] text-accent-gold uppercase font-bold leading-none mt-0.5">{client.businessType}</p>
                                    )}
                                    <p className="text-[10px] text-text-muted uppercase tracking-wider">ID: {client.id.toUpperCase()}</p>
                                </div>
                                <Check size={14} className="text-text-green opacity-0 group-hover:opacity-100 transition-opacity" />
                            </button>
                        ))}
                        {filteredRegistry.length === 0 && (
                            <div className="text-center py-12 border border-dashed border-border-sub rounded-lg bg-bg-primary/50">
                                <p className="text-[10px] text-text-muted uppercase font-bold tracking-wider ">No matching clients</p>
                            </div>
                        )}
                    </div>
                </ScrollArea>
                <DialogFooter className="p-4 bg-bg-secondary/30 border-t border-border-default">
                    <Button variant="outline" className="w-full text-[10px] uppercase font-bold tracking-wider h-9" onClick={() => setIsRegistryOpen(false)}>Close</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>

        {/* SITE REGISTRY POPUP */}
        <Dialog open={isSiteRegistryOpen} onOpenChange={setIsSiteRegistryOpen}>
            <DialogContent className="sm:max-w-[500px] bg-bg-elevated border-border-default p-0 flex flex-col max-h-[80vh] shadow-2xl">
                <DialogHeader className="p-6 pb-2 text-left">
                    <div className="flex items-center gap-2 mb-1">
                        <Navigation className="text-accent-gold h-5 w-5" />
                        <DialogTitle className="text-lg font-bold text-text-primary">Select site</DialogTitle>
                    </div>
                    <DialogDescription className="text-xs text-left">Pick a saved site for <span className="text-text-primary font-bold">{formData.client}</span>.</DialogDescription>
                </DialogHeader>
                <ScrollArea className="flex-1 px-6 py-4 text-left">
                    <div className="space-y-1">
                        {selectedClient?.managedSites?.map(site => (
                            <button
                                key={site.id}
                                type="button"
                                onClick={() => selectSiteFromRegistry(site)}
                                className="w-full p-4 rounded hover:bg-bg-tertiary transition-colors text-left group active:bg-brand-red-dim border border-transparent hover:border-border-sub"
                            >
                                <div className="flex justify-between items-start gap-3">
                                    <div className="space-y-0.5 text-left">
                                        <p className="text-xs font-bold text-text-primary tracking-tight group-hover:text-accent-gold transition-colors">{site.name}</p>
                                        <p className="text-[10px] text-text-muted flex items-center gap-1.5">
                                            <MapPin size={10} className="text-brand-red shrink-0" />
                                            <span className="truncate">{site.location}</span>
                                        </p>
                                    </div>
                                    <Check size={14} className="text-text-green opacity-0 group-hover:opacity-100 transition-opacity mt-1" />
                                </div>
                            </button>
                        ))}
                        {(!selectedClient?.managedSites || selectedClient.managedSites.length === 0) && (
                            <div className="text-center py-12 border border-dashed border-border-sub rounded-lg bg-bg-primary/50">
                                <p className="text-[10px] text-text-muted uppercase font-bold tracking-wider ">No saved sites for this client</p>
                            </div>
                        )}
                    </div>
                </ScrollArea>
                <DialogFooter className="p-4 bg-bg-secondary/30 border-t border-border-default">
                    <Button variant="outline" className="w-full text-[10px] uppercase font-bold tracking-wider h-9" onClick={() => setIsSiteRegistryOpen(false)}>Close</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    </>
  );
}
