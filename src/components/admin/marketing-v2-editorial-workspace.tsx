import {useEffect,useState} from "react";
import {EditorError} from "../../lib/marketing-v2/advanced-editor";
import type {EditorDraft,Piece} from "../../lib/marketing-v2/advanced-editor";
import {blankEditorial,readEditorialWorkspace,searchEditorialArticles,savePieceEditorial,saveArticleProposal} from "../../lib/marketing-v2/editorial-persistence";
import type {ArticleOption,EditorialWorkspace,ProposalInput,EditorialPreviewPiece} from "../../lib/marketing-v2/editorial-persistence";
import type {PieceEditorial,EditorialPlacement} from "../../lib/marketing-v2/editorial-draft-contract";
import {MarketingV2ArticleSimulation} from "./marketing-v2-article-simulation";

const field="w-full min-w-0 rounded-lg border border-sk-border-2 bg-sk-bg-1 p-2 text-sk-text-1";
const action="rounded-lg border border-sk-border-2 px-3 py-2 text-sm text-sk-accent disabled:opacity-40";
const metadata=[
 ["title","Título de pieza",180,"text"],["description","Descripción de pieza",4000,"text"],
 ["sourceUrl","Fuente de pieza HTTPS",2000,"url"],["destinationUrl","Destino privado de pieza HTTPS",2000,"url"],["verifiedOn","Verificada el",10,"date"],["reviewBy","Revisar el",10,"date"],
 ["customText","Texto personalizado",500,"text"],["customCode","Código personalizado",120,"text"]
] as const;
const emptyProposal=():ProposalInput=>({articleId:"",placement:"article_mid",priority:0,desktop:null,mobile:null});
type Props={
 draft:EditorDraft;pieces:Piece[];busy:boolean;editable:boolean;
 run:(fn:(current:()=>boolean)=>Promise<void>)=>Promise<void>;
 onDirtyChange:(dirty:boolean)=>void;onRevision:(revision:number)=>void;onMessage:(message:string)=>void;onPreview:(p:EditorialPreviewPiece)=>void;
};
export function MarketingV2EditorialWorkspace({draft,pieces,busy,editable,run,onDirtyChange,onRevision,onMessage,onPreview}:Props){
 const [workspace,setWorkspace]=useState<EditorialWorkspace|null>(null);
 const [pieceId,setPieceId]=useState(""),[pieceForm,setPieceForm]=useState<PieceEditorial>(blankEditorial);
 const [term,setTerm]=useState(""),[found,setFound]=useState<ArticleOption[]>([]),[more,setMore]=useState(false);
 const [proposal,setProposal]=useState<ProposalInput>(emptyProposal),[ruleDirty,setRuleDirty]=useState(false);
 const loaded=!!workspace&&workspace.revision===draft.revision;
 const canWrite=loaded&&editable&&!busy;
 const selectedPiece=workspace?.pieces.find(p=>p.id===pieceId),existing=workspace?.proposals.find(p=>p.contentId===proposal.articleId&&p.placement===proposal.placement);
 const savedProposal:ProposalInput=existing?{articleId:proposal.articleId,placement:proposal.placement,priority:existing.priority,desktop:existing.desktop,mobile:existing.mobile}:{...emptyProposal(),articleId:proposal.articleId,placement:proposal.placement};
 const pieceDirty=!!selectedPiece&&JSON.stringify(pieceForm)!==JSON.stringify(selectedPiece.editorial);
 const proposalDirty=!!workspace&&!!proposal.articleId&&JSON.stringify(proposal)!==JSON.stringify(savedProposal);
 const dirty=pieceDirty||proposalDirty||ruleDirty;
 useEffect(()=>{onDirtyChange(dirty);},[dirty,onDirtyChange]);
 useEffect(()=>()=>onDirtyChange(false),[onDirtyChange]);
 const allArticles=Array.from(new Map([...(workspace?.articles??[]),...found].map(a=>[a.id,a])).values());
 const articleLabel=(id:string|null)=>allArticles.find(a=>a.id===id)?.title??id??"Artículo sin identificar";
 const pieceLabel=(p:Piece)=>"v"+p.version+" · "+(p.device==="desktop"?"PC":"Móvil")+" · "+p.alt;
 function selectPiece(id:string){setPieceId(id);setPieceForm(workspace?.pieces.find(p=>p.id===id)?.editorial??blankEditorial());}
 function selectScope(articleId:string,placement:EditorialPlacement){
  const p=workspace?.proposals.find(x=>x.contentId===articleId&&x.placement===placement);
  setProposal(p?{articleId,placement,priority:p.priority,desktop:p.desktop,mobile:p.mobile}:{...emptyProposal(),articleId,placement});
 }
 async function load(){
  await run(async current=>{
   const w=await readEditorialWorkspace(draft);if(!current())return;
   setWorkspace(w);setPieceId("");setPieceForm(blankEditorial());setProposal(emptyProposal());setFound([]);setMore(false);setTerm("");
   onMessage("Datos editoriales privados consultados.");
  });
 }
 async function search(){
  await run(async current=>{const r=await searchEditorialArticles(term);if(current()){setFound(r.articles);setMore(r.more);onMessage("Catálogo de artículos consultado.");}});
 }
 async function updatePiece(){
  await run(async current=>{
   if(!canWrite||!selectedPiece||selectedPiece.approved)throw new EditorError("Selecciona una pieza privada editable.");
   const revision=await savePieceEditorial(draft,pieceId,pieceForm);if(!current())return;
   onRevision(revision);setWorkspace(null);
   const w=await readEditorialWorkspace({...draft,revision});if(current()){
    setWorkspace(w);setPieceForm(w.pieces.find(p=>p.id===pieceId)?.editorial??blankEditorial());onMessage("Metadatos de pieza guardados. No se publicó.");
   }
  });
 }
 async function updateScope(remove=false){
  await run(async current=>{
   if(!canWrite)throw new EditorError("Consulta el borrador guardado.");
   const revision=await saveArticleProposal(draft,proposal,existing?.id??null,remove);if(!current())return;
   onRevision(revision);setWorkspace(null);
   const w=await readEditorialWorkspace({...draft,revision});if(current()){
    setWorkspace(w);if(remove)setProposal({...emptyProposal(),articleId:proposal.articleId,placement:proposal.placement});
    onMessage(remove?"Propuesta específica retirada del borrador. Las imágenes se conservan.":"Propuesta por artículo guardada. No se publicó.");
   }
  });
 }
 return <section aria-label="Editorial privada por pieza y artículo" className="space-y-3 min-w-0 rounded-lg border border-sk-border-2 p-3">
  <h4 className="font-bold text-sk-text-1">Editorial por pieza y artículo</h4>
  <p className="text-sm text-sk-text-2">Solo propuestas privadas. No modifica los banners antiguos ni autoriza publicación.</p>
  <button className={action} disabled={busy||dirty} onClick={()=>void load()}>Consultar detalles editoriales</button>
  {dirty&&<p role="status" className="text-sm text-sk-text-2">Hay cambios editoriales sin guardar. Guarda o descarta antes de cambiar de pieza, artículo o campaña.</p>}
  {loaded&&!editable&&draft.status==="draft"&&<p className="text-sm text-sk-text-2">Guarda los cambios generales o resuelve el conflicto antes de editar datos específicos.</p>}
  {workspace&&!loaded&&<p className="text-sm text-sk-text-2">La revisión cambió. Consulta de nuevo antes de editar.</p>}
  {loaded&&workspace&&<>
   <label className="block text-sm text-sk-text-1">Pieza editorial<select className={field} value={pieceId} disabled={busy||dirty} onChange={e=>selectPiece(e.target.value)}>
    <option value="">Selecciona una pieza</option>{pieces.filter(p=>workspace.pieces.some(r=>r.id===p.id)).map(p=><option key={p.id} value={p.id}>{pieceLabel(p)}</option>)}
   </select></label>
   {selectedPiece&&<fieldset disabled={!canWrite||selectedPiece.approved||proposalDirty||ruleDirty} className="grid min-w-0 gap-2 sm:grid-cols-2">
    <legend className="font-semibold text-sk-text-1">Metadatos independientes de la imagen</legend>
    {metadata.map(([key,label,max,type])=><label key={key} className="block min-w-0 text-sm text-sk-text-1">{label}<input type={type} className={field} maxLength={max} value={pieceForm[key]} onChange={e=>setPieceForm(p=>({...p,[key]:e.target.value}))}/></label>)}
    <p className="text-sm text-sk-text-2">El destino privado de la pieza es independiente de la fuente y de la campaña. Vacío no autoriza ningún enlace. La simulación no muestra destinos.</p>
    <button className={action} onClick={()=>void updatePiece()}>Guardar metadatos de pieza</button>
   </fieldset>}
   {pieceDirty&&<button className={action} disabled={busy} onClick={()=>selectPiece(pieceId)}>Descartar cambios de pieza</button>}
   <div className="border-t border-sk-border-2 pt-3 space-y-2">
    <h5 className="font-semibold text-sk-text-1">Propuestas específicas de artículos · {workspace.proposals.length}</h5>
    {workspace.proposals.length>0&&<label className="block min-w-0 text-sm text-sk-text-1">Propuestas guardadas<select className={field} disabled={busy||dirty} value={existing?.id??""} onChange={e=>{const p=workspace.proposals.find(x=>x.id===e.target.value);if(p?.contentId)selectScope(p.contentId,p.placement);else setProposal(emptyProposal());}}>
     <option value="">Elegir propuesta</option>{workspace.proposals.map(p=><option key={p.id} value={p.id}>{articleLabel(p.contentId)} · {p.placement==="article_mid"?"Mitad":"Final"}</option>)}
    </select></label>}
    <div className="flex flex-wrap items-end gap-2">
     <label className="flex-1 min-w-0 text-sm text-sk-text-1">Buscar artículo por título o ID<input className={field} maxLength={120} value={term} disabled={busy} onChange={e=>setTerm(e.target.value)}/></label>
     <button className={action} disabled={busy} onClick={()=>void search()}>Buscar artículos</button>
    </div>
    {more&&<p className="text-sm text-sk-text-2">Se muestran los primeros 50 resultados. Refina la búsqueda.</p>}
    <label className="block min-w-0 text-sm text-sk-text-1">Artículo específico<select className={field} disabled={busy||dirty} value={proposal.articleId} onChange={e=>selectScope(e.target.value,proposal.placement)}>
     <option value="">Selecciona un artículo</option>{proposal.articleId&&!allArticles.some(a=>a.id===proposal.articleId)&&<option value={proposal.articleId}>{proposal.articleId} · no encontrado</option>}
     {allArticles.map(a=><option key={a.id} value={a.id}>{a.title} · {a.published?"Publicado":"Borrador"}</option>)}
    </select></label>
    <label className="block min-w-0 text-sm text-sk-text-1">Ubicación específica<select className={field} disabled={busy||dirty} value={proposal.placement} onChange={e=>selectScope(proposal.articleId,e.target.value as EditorialPlacement)}><option value="article_mid">Artículo · Mitad</option><option value="article_end">Artículo · Final</option></select></label>
    <fieldset className="grid min-w-0 gap-2 sm:grid-cols-2" disabled={!canWrite||!proposal.articleId||pieceDirty||ruleDirty}>
     <legend className="text-sm text-sk-text-2">Propuesta deshabilitada</legend>
     <label className="text-sm text-sk-text-1">Prioridad específica<input type="number" min={0} max={100} step={1} className={field} value={proposal.priority} onChange={e=>setProposal(p=>({...p,priority:Number(e.target.value)}))}/></label>
     {(["desktop","mobile"] as const).map(device=><label key={device} className="text-sm text-sk-text-1">Imagen específica · {device==="desktop"?"PC":"Móvil"}<select className={field} value={proposal[device]??""} onChange={e=>setProposal(p=>({...p,[device]:e.target.value||null}))}><option value="">Sin imagen</option>{pieces.filter(p=>p.device===device&&p.format==="billboard"&&workspace.pieces.some(x=>x.id===p.id&&!x.approved)).map(p=><option key={p.id} value={p.id}>{pieceLabel(p)}</option>)}</select></label>)}
     <div className="flex flex-wrap gap-2 sm:col-span-2">
      <button className={action} disabled={!allArticles.some(a=>a.id===proposal.articleId)||!Number.isInteger(proposal.priority)||proposal.priority<0||proposal.priority>100} onClick={()=>void updateScope()}>Guardar propuesta por artículo</button>
      {existing&&<button className={action} disabled={proposalDirty} onClick={()=>void updateScope(true)}>Retirar propuesta específica</button>}
     </div>
    </fieldset>
    {proposalDirty&&<button className={action} disabled={busy} onClick={()=>setProposal(savedProposal)}>Descartar cambios de propuesta</button>}
    {existing&&<div className="flex flex-wrap gap-2">{(["desktop","mobile"] as const).map(device=>{
     const p=pieces.find(x=>x.id===existing[device]);return <button key={device} className={action} disabled={busy||!p} onClick={()=>{if(p)onPreview(p);}}>Previsualizar propuesta {device==="desktop"?"PC":"Móvil"}</button>;
    })}</div>}
    {proposal.articleId&&allArticles.some(a=>a.id===proposal.articleId)&&<MarketingV2ArticleSimulation key={proposal.articleId+":"+proposal.placement+":"+draft.revision} articleId={proposal.articleId} placement={proposal.placement} busy={busy} editable={canWrite&&!pieceDirty&&!proposalDirty} blocked={pieceDirty||proposalDirty} onDirtyChange={setRuleDirty} run={run} onMessage={onMessage} onPreview={onPreview}/>}
    <p className="text-sm text-sk-text-2">La propuesta específica no hereda la imagen de otro dispositivo. La vista previa usa la pieza guardada, sin enlace comercial.</p>
   </div>
  </>}
 </section>;
}
