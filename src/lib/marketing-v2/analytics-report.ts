import type {MarketingEvent} from "./analytics";
type Row={campaign_id:string;placement:string;impressions:number;qualified_clicks:number;other_clicks:number;terms_clicks:number;ctr:number|null};
/** Synthetic reporting reference. UTC half-open impression cohort; allow matching click up to 5 minutes after impression. */
export function aggregateMarketingEvents(events:readonly MarketingEvent[],from:string,to:string):Row[]{
 const start=Date.parse(from),end=Date.parse(to);if(!Number.isFinite(start)||!Number.isFinite(end)||start>=end)return [];
 const unique=new Map<string,MarketingEvent>(),conflicts=new Set<string>();
 for(const e of events){
  if(e.properties.schema_version!==2||e.properties.$host!=="sharkania.com"||!Number.isFinite(Date.parse(e.occurred_at)))continue;
  const prev=unique.get(e.event_id);if(prev&&JSON.stringify(prev)!==JSON.stringify(e))conflicts.add(e.event_id);else if(!prev)unique.set(e.event_id,e);
 }
 for(const id of conflicts)unique.delete(id);
 const rows=new Map<string,Row>(),impressions=new Map<string,MarketingEvent>(),counted=new Set<string>();
 const inWindow=(e:MarketingEvent)=>Date.parse(e.occurred_at)>=start&&Date.parse(e.occurred_at)<end;
 const row=(e:MarketingEvent)=>{const p=e.properties,k=p.campaign_id+"|"+p.placement;let r=rows.get(k);if(!r){r={campaign_id:p.campaign_id,placement:p.placement,impressions:0,qualified_clicks:0,other_clicks:0,terms_clicks:0,ctr:null};rows.set(k,r);}return r;};
 const comparable=(a:MarketingEvent,b:MarketingEvent)=>{const x=a.properties,y=b.properties,delta=Date.parse(b.occurred_at)-Date.parse(a.occurred_at);return x.campaign_id===y.campaign_id&&x.placement===y.placement&&x.creative_id===y.creative_id&&x.campaign_revision===y.campaign_revision&&x.creative_revision===y.creative_revision&&x.device_class===y.device_class&&x.page_family===y.page_family&&x.partner===y.partner&&x.destination_host===y.destination_host&&delta>=0&&delta<=300000;};
 for(const e of unique.values())if(e.event==="partner_promotion_impression"&&e.properties.visible_impression&&e.properties.impression_id===e.event_id&&e.properties.destination_type==="affiliate"){impressions.set(e.event_id,e);if(inWindow(e))row(e).impressions++;}
 for(const e of unique.values()){
  if(e.event==="partner_promotion_terms_click"&&e.properties.destination_type==="official_terms"){if(inWindow(e))row(e).terms_clicks++;continue;}
  if(e.event!=="partner_promotion_click"||e.properties.destination_type!=="affiliate")continue;
  const id=e.properties.impression_id,imp=id?impressions.get(id):undefined;
  if(id&&imp&&e.properties.visible_impression&&comparable(imp,e)){if(!counted.has(id)){counted.add(id);if(inWindow(imp))row(imp).qualified_clicks++;}}
  else if(inWindow(e))row(e).other_clicks++;
 }
 return [...rows.values()].map(r=>({...r,ctr:r.impressions?r.qualified_clicks/r.impressions:null})).sort((a,b)=>(a.campaign_id+"|"+a.placement).localeCompare(b.campaign_id+"|"+b.placement));
}
