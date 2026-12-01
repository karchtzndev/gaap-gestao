"use strict";
/* ---------- GAAP · importar ordens do TracOS (CSV, Excel ou XML) e distribuir no período ----------
   Só para o responsável (dono). Você diz o profissional e o período, preenche os horários de CADA dia
   (entrada, saída para o almoço, retorno e saída) e só então envia o arquivo do TracOS: o app divide as
   ordens nesses horários, pulando o almoço. Pula as ordens que o profissional já tem lançadas, deixa de
   fora os dias que ele já tem lançamentos e não põe nenhuma ordem num dia anterior ao da sua criação.
   Nada disso aparece para o funcionário. */

/* ===== lógica pura (testável) ===== */
function impMinHM(m){ m = Math.round(m); const h = Math.floor(m/60), mm = ((m%60)+60)%60; return String(h).padStart(2,"0")+":"+String(mm).padStart(2,"0"); }
function impNetMin(d){
  const e = hm(d.entrada), as = hm(d.almoco), ar = hm(d.retorno), s = hm(d.saida);
  if(e==null || s==null || s<=e) return 0;
  const temAlm = as!=null && ar!=null && ar>as && as>=e && ar<=s;
  return temAlm ? (as-e)+(s-ar) : (s-e);
}
// divide um dia em n fatias de tempo líquido igual, em sequência, pulando o almoço
function impFatiarDia(d, n){
  if(n<=0) return [];
  const e = hm(d.entrada), as = hm(d.almoco), ar = hm(d.retorno), s = hm(d.saida);
  const temAlm = as!=null && ar!=null && ar>as && as>=e && ar<=s;
  const manha = temAlm ? (as-e) : 0;
  const net = impNetMin(d);
  const mapa = p => (!temAlm || p<=manha) ? e+p : ar+(p-manha); // posição líquida -> relógio
  const out = [];
  for(let i=0;i<n;i++){
    const ni = i*net/n, nf = (i+1)*net/n;
    const cruza = temAlm && ni<manha && nf>manha;
    out.push({ inicio:impMinHM(mapa(ni)), fim:impMinHM(mapa(nf)),
      almIni: cruza?impMinHM(as):"", almFim: cruza?impMinHM(ar):"" });
  }
  return out;
}
// distribui as ordens pelos dias: a cada dia, a parte proporcional ao que sobra (horas do dia / horas que faltam),
// só com ordens já criadas até aquele dia (as mais antigas primeiro); o último dia leva o que restar
function impDistribuir(ordens, dias){
  const nets = dias.map(impNetMin), ult = nets.reduce((a,n,i)=>n>0?i:a, -1);
  if(!ordens.length || ult<0) return [];
  let pend = ordens.map((o,idx)=>({o,idx}));
  if(ordens.some(o=>o.criado)) pend.sort((a,b)=>(a.o.criado||"").localeCompare(b.o.criado||"") || ((+a.o.os||0)-(+b.o.os||0)) || a.idx-b.idx);
  pend = pend.map(x=>x.o);
  const res = [];
  dias.forEach((d,i)=>{
    if(i>ult || !nets[i]) return;
    const restNet = nets.slice(i).reduce((s,x)=>s+x,0);
    const eleg = pend.filter(o=>!o.criado || o.criado<=d.data);
    const tomar = i===ult ? pend.slice() : eleg.slice(0, Math.min(eleg.length, Math.round(pend.length*nets[i]/restNet)));
    pend = pend.filter(o=>!tomar.includes(o));
    impFatiarDia(d, tomar.length).forEach((f,k)=>res.push({...tomar[k], data:d.data, ...f, antes:!!(tomar[k].criado && d.data<tomar[k].criado)}));
  });
  return res;
}
const impSemZeros = s => String(s??"").replace(/\D/g,"").replace(/^0+/,"");
// a ordem já está lançada para esse profissional (mesmo nº da OS ou mesmo ID do TracOS)?
function impJaLancada(o, prof, ap){
  return (ap||[]).some(e=>!e.excluido && (e.profissional||"")===(prof||"") &&
    ((o.os && impSemZeros(e.os)===impSemZeros(o.os)) || (o.tracos && String(e.tracos||"")===String(o.tracos))));
}

/* ===== leitura do arquivo ===== */
async function impLerTexto(file){
  const buf = new Uint8Array(await file.arrayBuffer());
  let enc = "utf-8";
  if(buf[0]===0xFF && buf[1]===0xFE) enc = "utf-16le"; else if(buf[0]===0xFE && buf[1]===0xFF) enc = "utf-16be";
  return new TextDecoder(enc).decode(buf).replace(/^﻿/, "");
}
// CSV de verdade: separador automático (tab, ; ou ,), aspas, "" dentro de aspas e quebra de linha dentro do campo
function impCsvAoa(txt){
  txt = String(txt||"").replace(/^﻿/, "");
  const prim = txt.split(/\r?\n/)[0] || "";
  const delim = ["\t",";",","].map(d=>[d, prim.split(d).length-1]).sort((a,b)=>b[1]-a[1])[0][0];
  const rows = []; let row = [], cell = "", q = false;
  const fechaLinha = () => { row.push(cell.trim()); cell = ""; if(row.some(x=>x!=="")) rows.push(row); row = []; };
  for(let i=0;i<txt.length;i++){
    const c = txt[i];
    if(q){ if(c==='"'){ if(txt[i+1]==='"'){ cell += '"'; i++; } else q = false; } else cell += c; }
    else if(c==='"' && cell==="") q = true;
    else if(c===delim){ row.push(cell.trim()); cell = ""; }
    else if(c==="\n" || c==="\r"){ if(c==="\r" && txt[i+1]==="\n") i++; fechaLinha(); }
    else cell += c;
  }
  if(cell!=="" || row.length) fechaLinha();
  return rows;
}
const impNorm = s => String(s??"").normalize("NFD").replace(/[̀-ͯ]/g,"").toLowerCase().trim();
function impDataCriada(v){
  v = String(v??"").trim();
  let m = v.match(/(\d{4})-(\d{2})-(\d{2})/); if(m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = v.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/); if(m) return `${m[3]}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}`;
  return "";
}
// título do TracOS: "000002219858 - 000200187994 - DESCRIÇÃO" = nº da OS (SAP) - Nota SAP - descrição
function impTitulo(t){
  const m = String(t??"").match(/^\s*0*(\d+)\s*-\s*0*(\d+)\s*-\s*([\s\S]*)$/);
  return m ? {os:m[1], nota:m[2], descricao:m[3].trim()} : {os:"", nota:"", descricao:String(t??"").trim()};
}
function impAoaParaOrdens(aoa){
  const limpas = aoa.filter(r=>r.some(c=>String(c??"").trim()));
  if(!limpas.length) return [];
  const head = limpas[0].map(impNorm), col = re => head.findIndex(h=>re.test(h));
  const iTit = col(/^titulo$/), iId = col(/^id$/);
  if(iTit>=0 && iId>=0){ // planilha "Ordem de serviço" do TracOS: ID, Título, Status, Criado em...
    const iCr = col(/^criado em$/), iSt = col(/^status$/), vistos = new Set();
    return limpas.slice(1).map(r=>{ const t = impTitulo(r[iTit]);
      return {os:t.os, nota:t.nota, tracos:String(r[iId]??"").replace(/\D/g,""), descricao:t.descricao, criado:iCr>=0?impDataCriada(r[iCr]):"", status:iSt>=0?String(r[iSt]??"").trim():""}; })
      .filter(o=>{ if(!(o.os||o.descricao) || /cancel/.test(impNorm(o.status))) return false;
        if(o.os){ if(vistos.has(o.os)) return false; vistos.add(o.os); } return true; });
  }
  // outras planilhas (ex.: o controle de ordens do próprio app): ORDEM, ID TRACTIAN, ..., DESCRIÇÃO
  let iOs = col(/ordem|^numero|^os$|^o\.?s\.?$/), iTid = col(/tractian|^id$/), iDesc = col(/descri|servi/);
  const temHead = iOs>=0 || iDesc>=0;
  if(iOs<0) iOs = 0;
  if(iDesc<0) iDesc = iTid>=0 ? (iTid+1) : 2;
  const corpo = temHead ? limpas.slice(1) : limpas;
  return corpo.map(r=>({ os:impSemZeros(r[iOs]), tracos:(iTid>=0?String(r[iTid]??""):"").replace(/\D/g,""), descricao:String(r[iDesc]??"").trim() }))
    .filter(o=>o.os || o.descricao);
}
const IMP_XLSX = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
async function impXmlOrdens(txt){
  // 1) muitos "Exportar Excel" do TracOS são XML (SpreadsheetML): o próprio XLSX lê
  try{ if(!window.XLSX) await loadScript(IMP_XLSX); const wb = window.XLSX.read(txt, {type:"string"});
    if(wb.SheetNames.length){ const ords = impAoaParaOrdens(window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], {header:1, raw:false, defval:""})); if(ords.length) return ords; }
  }catch(e){}
  // 2) XML genérico: acha o elemento que se repete como "ordem" e lê os campos pelo nome da tag
  const doc = new DOMParser().parseFromString(txt, "application/xml");
  if(doc.querySelector("parsererror")) return [];
  const campo = (el, re) => { for(const c of el.children){ if(re.test(c.tagName) && !c.children.length){ const v = (c.textContent||"").trim(); if(v) return v; } } return ""; };
  const tags = {}; doc.querySelectorAll("*").forEach(el=>{ if(el.children.length) tags[el.tagName] = (tags[el.tagName]||0)+1; });
  let melhor = [];
  Object.keys(tags).forEach(tag=>{
    const linhas = [...doc.getElementsByTagName(tag)].map(el=>{
      const t = impTitulo(campo(el, /titulo/i));
      return { os: t.os || impSemZeros(campo(el, /^(ordem|numero|num|os|codigo)$|ordem|numero/i)), nota:t.nota,
        tracos: campo(el, /tractian|tracos|idtrac|^id$/i).replace(/\D/g,""),
        descricao: t.descricao || campo(el, /descri|servi|atividade|nome/i),
        criado: impDataCriada(campo(el, /criado|created/i)) };
    }).filter(o=>o.os || o.descricao);
    if(linhas.length > melhor.length) melhor = linhas;
  });
  return melhor;
}
async function impLerArquivo(file){
  const nome = (file.name||"").toLowerCase();
  if(nome.endsWith(".xml")) return impXmlOrdens(await impLerTexto(file));
  if(nome.endsWith(".csv") || nome.endsWith(".txt")) return impAoaParaOrdens(impCsvAoa(await impLerTexto(file)));
  if(!window.XLSX) await loadScript(IMP_XLSX);
  const wb = window.XLSX.read(new Uint8Array(await file.arrayBuffer()), {type:"array"});
  const ws = wb.Sheets[wb.SheetNames[0]];
  return impAoaParaOrdens(window.XLSX.utils.sheet_to_json(ws, {header:1, raw:false, defval:""}));
}

/* ===== telas ===== */
function impUnidades(){ const s = new Set(); state.ap.forEach(e=>{ if(e.cliente) s.add(e.cliente); }); lines(state.cfg.unidades).forEach(u=>s.add(u)); return [...s]; }
function impUltima(){ try{ return JSON.parse(localStorage.getItem("gaap-imp-ult")||"{}") || {}; }catch(e){ return {}; } }
// horário de um dia: o padrão digitado; no sábado, a jornada de sábado dos Ajustes (sem almoço se ele cair fora)
function impDiaPadrao(data){
  const P = state.imp.padrao, wd = parseYmd(data).getDay(), j = (state.cfg.jornada||{})[wd];
  if(wd===6 && j && j.ini && j.fim){
    const ai = hm(P.almoco), af = hm(P.retorno), dentro = ai!=null && af!=null && ai>=hm(j.ini) && af<=hm(j.fim);
    return {entrada:j.ini, almoco:dentro?P.almoco:"", retorno:dentro?P.retorno:"", saida:j.fim};
  }
  return {entrada:P.entrada, almoco:P.almoco, retorno:P.retorno, saida:P.saida};
}
function impPadraoDias(){
  const o = state.imp, de = parseYmd(o.de), ate = parseYmd(o.ate), dias = [];
  for(let d = new Date(de); d <= ate; d.setDate(d.getDate()+1)){
    const data = ymd(d), dom = d.getDay()===0, fer = !!holidayName(data);
    // dia em que o profissional já tem lançamentos começa desmarcado (para não sobrepor o que já foi feito)
    const ja = state.ap.filter(e=>!e.excluido && e.data===data && (e.profissional||"")===(o.prof||"")).length;
    dias.push({data, ja, incluir: !dom && !fer && !ja, ...impDiaPadrao(data)});
  }
  return dias;
}
function impConfigHtml(){
  const o = state.imp, ps = profs(), uni = impUnidades();
  return `<header><h2>Importar ordens do TracOS</h2><button class="iconbtn" data-act="closeModal" aria-label="Fechar">✕</button></header>
  <form class="form" id="impForm">
    <p class="muted" style="margin:0"><b>Passo 1 de 3.</b> Diga de quem são, onde e o período. Depois você preenche os horários de cada dia e, por último, envia o arquivo do TracOS (CSV, Excel ou XML) para distribuir as ordens.</p>
    <label class="field"><span>Profissional</span><select id="imp-prof"><option value="">(sem profissional)</option>${ps.map(n=>`<option ${o.prof===n?"selected":""}>${esc(n)}</option>`).join("")}</select></label>
    <label class="field"><span>Unidade</span><input id="imp-uni" list="imp-unis" value="${esc(o.unidade||"")}" placeholder="Ex.: 1001 - ANÁPOLIS"><datalist id="imp-unis">${uni.map(u=>`<option value="${esc(u)}">`).join("")}</datalist></label>
    <label class="field"><span>Empresa / contratante (opcional)</span><input id="imp-emp" value="${esc(o.empresa||"")}" placeholder="${esc(state.cfg.contratante||"")}"></label>
    <div class="grid2">
      <label class="field"><span>De</span><input type="date" id="imp-de" value="${esc(o.de)}"></label>
      <label class="field"><span>Até</span><input type="date" id="imp-ate" value="${esc(o.ate)}"></label>
    </div>
    <p class="muted" style="margin:6px 0 0"><b>Horário sugerido</b> (só um ponto de partida: no próximo passo você digita o horário de cada dia):</p>
    <div class="grid2">
      <label class="field"><span>Entrada</span><input type="time" id="imp-e" value="${o.padrao.entrada}"></label>
      <label class="field"><span>Saída p/ almoço</span><input type="time" id="imp-a" value="${o.padrao.almoco}"></label>
      <label class="field"><span>Retorno do almoço</span><input type="time" id="imp-r" value="${o.padrao.retorno}"></label>
      <label class="field"><span>Saída</span><input type="time" id="imp-s" value="${o.padrao.saida}"></label>
    </div>
    <footer><span></span><button class="btn primary" type="submit">Próximo: horário de cada dia ›</button></footer>
  </form>`;
}
function impDiasHtml(){
  const o = state.imp, incl = o.dias.filter(d=>d.incluir), prev = o.ordens.length ? impDistribuir(o.ordens, incl) : [];
  const porData = {}; prev.forEach(r=>porData[r.data]=(porData[r.data]||0)+1);
  return `<header><h2>Horários por dia</h2><button class="iconbtn" data-act="closeModal" aria-label="Fechar">✕</button></header>
  <p class="muted" style="margin:0"><b>Passo 2 de 3.</b> Digite os horários de <b>cada dia</b> (entrada, saída p/ almoço, retorno e saída): podem ser diferentes de um dia para o outro. Deixe o almoço vazio no dia sem almoço. Domingos, feriados e dias em que ${esc(o.prof||"o profissional")} já tem lançamentos começam desmarcados. No próximo passo você envia o arquivo do TracOS, e as ordens são divididas nesses horários.</p>
  <div class="row" style="margin:8px 0 0"><button type="button" class="btn sm" data-act="impRepetir">Copiar o 1º dia marcado para todos os outros</button></div>
  <div class="implista">
    ${o.dias.map((d,i)=>{ const dom = parseYmd(d.data).getDay()===0, fer = holidayName(d.data); const n = porData[d.data]||0;
      return `<div class="impdia ${d.incluir?"":"off"}" data-i="${i}">
        <label class="check impchk"><input type="checkbox" data-imp="dia" data-i="${i}" ${d.incluir?"checked":""}> <b>${wdl(d.data)}</b> <span class="mono">${fdate(d.data)}</span>${fer?` <span class="pill warn">${esc(fer)}</span>`:dom?` <span class="pill">domingo</span>`:""}${d.ja?` <span class="pill warn">já tem ${d.ja} lançamento(s)</span>`:""}</label>
        <div class="imph">
          <label class="impc"><small>Entrada</small><input type="time" data-imp="entrada" data-i="${i}" value="${d.entrada}"></label>
          <label class="impc"><small>Saída p/ almoço</small><input type="time" data-imp="almoco" data-i="${i}" value="${d.almoco}"></label>
          <label class="impc"><small>Retorno</small><input type="time" data-imp="retorno" data-i="${i}" value="${d.retorno}"></label>
          <label class="impc"><small>Saída</small><input type="time" data-imp="saida" data-i="${i}" value="${d.saida}"></label>
          <span class="mono muted impn">${n?`${n} OS`:"—"}</span>
        </div>
      </div>`; }).join("")}
  </div>
  <footer><button class="btn" data-act="impVoltar">‹ Voltar</button><button class="btn primary" data-act="impArquivo">Enviar arquivo do TracOS ›</button></footer>`;
}
function impResumoHtml(){
  const o = state.imp, incl = o.dias.filter(d=>d.incluir), prev = impDistribuir(o.ordens, incl);
  state.imp.gerado = prev;
  const porData = {}; prev.forEach(r=>{ (porData[r.data]=porData[r.data]||[]).push(r); });
  const horasDe = r => { const c = calc({data:r.data, inicio:r.inicio, fim:r.fim, almIni:r.almIni, almFim:r.almFim}); return c.total; };
  const totalH = prev.reduce((s,r)=>s+horasDe(r),0), antes = prev.filter(r=>r.antes).length, pul = o.puladas || [];
  return `<header><h2>Conferir antes de lançar</h2><button class="iconbtn" data-act="closeModal" aria-label="Fechar">✕</button></header>
  <p class="muted" style="margin:0">${prev.length} ordens em ${Object.keys(porData).length} dia(s) · ${fdec(totalH)} horas · ${esc(o.prof||"sem profissional")}${o.unidade?` · ${esc(o.unidade)}`:""}.</p>
  ${pul.length?`<details class="muted" style="margin:6px 0"><summary>${pul.length} ordem(ns) do arquivo já estavam lançadas e foram puladas</summary><p style="margin:4px 0 0">${pul.map(x=>esc(x.os||x.tracos)).join(" · ")}</p></details>`:""}
  ${antes?`<div class="warnbox">${antes} ordem(ns) ficaram num dia anterior ao da criação no TracOS: faltou dia depois da criação. Inclua mais dias no período para corrigir.</div>`:""}
  <div class="tablewrap" style="max-height:48vh;overflow:auto"><table><thead><tr><th>Dia</th><th>OS</th><th>Início</th><th>Fim</th><th>Descrição</th></tr></thead><tbody>
    ${prev.map(r=>`<tr><td class="mono">${fdate(r.data)}</td><td class="mono">${esc(r.os||"-")}</td><td class="mono">${r.inicio}</td><td class="mono">${r.fim}${r.almIni?` <span class="muted">(alm ${r.almIni}–${r.almFim})</span>`:""}</td><td>${esc((r.descricao||"").slice(0,60))}${r.antes?` <span class="pill warn">criada ${fdate(r.criado)}</span>`:""}</td></tr>`).join("")}
  </tbody></table></div>
  <footer><button class="btn" data-act="impDias">‹ Voltar</button><button class="btn primary" data-act="impSalvar">Lançar ${prev.length} ordens</button></footer>`;
}

window.addEventListener("DOMContentLoaded", ()=>Object.assign(A, {
  impOrdens(){ // passo 1: abre a configuração (o arquivo vem só no fim)
    if(state.worker) return;
    const hoje = today(), ult = impUltima(), ps = profs(), j = (state.cfg.jornada||{})[1] || {}, a = state.cfg.almoco || {};
    state.imp = { ordens:[], puladas:[], prof: ps.includes(ult.prof) ? ult.prof : (ps[0]||""), unidade: ult.unidade || impUnidades()[0] || "", empresa: ult.empresa || "", de:hoje, ate:hoje,
      padrao:{entrada:j.ini||"07:00", almoco:a.ini||"12:00", retorno:a.fim||"13:00", saida:j.fim||"16:00"}, dias:[] };
    openModal(impConfigHtml());
  },
  impVoltar(){ openModal(impConfigHtml()); },
  impRepetir(){ const o = state.imp, ini = o.dias.find(d=>d.incluir); if(!ini) return; o.dias.forEach(d=>{ if(d.incluir){ d.entrada = ini.entrada; d.almoco = ini.almoco; d.retorno = ini.retorno; d.saida = ini.saida; } }); openModal(impDiasHtml()); toast("Horário copiado para os dias marcados."); },
  impDias(){ openModal(impDiasHtml()); },
  impArquivo(){ // passo 3: envia o arquivo do TracOS, que divide as ordens nos horários
    if(state.worker) return;
    if(!state.imp || !state.imp.dias.some(d=>d.incluir)){ toast("Marque pelo menos um dia."); return; }
    const i = $("#imp-arq") || Object.assign(document.createElement("input"), {type:"file", id:"imp-arq", accept:".csv,.xlsx,.xls,.xml,.txt", hidden:true});
    if(!i.isConnected) document.body.appendChild(i);
    i.value = ""; i.onchange = async () => { const f = i.files[0]; if(!f) return;
      toast("Lendo o arquivo do TracOS…");
      try{ const todas = await impLerArquivo(f);
        if(!todas.length){ toast("Não encontrei ordens no arquivo. Use o CSV, o Excel ou o XML da lista de ordens do TracOS."); return; }
        const o = state.imp;
        o.puladas = todas.filter(x=>impJaLancada(x, o.prof, state.ap));
        o.ordens = todas.filter(x=>!o.puladas.includes(x));
        if(!o.ordens.length){ toast(`As ${todas.length} ordens do arquivo já estão lançadas para ${o.prof||"esse profissional"}.`); return; }
        openModal(impResumoHtml());
      }catch(err){ toast("Não consegui ler o arquivo. Tente o CSV, o Excel (.xlsx) ou o XML do TracOS."); }
    };
    i.click();
  },
  async impSalvar(b){
    if(state.worker) return;
    const o = state.imp, lista = o.gerado || [];
    if(!lista.length){ toast("Nada para lançar."); return; }
    b.disabled = true; const total = lista.length, emp = (o.empresa||"").trim(), tag = "lote-tractian-" + today(); let feitos = 0, bloq = 0;
    for(const r of lista){
      if(lockOf(r.data, emp || state.cfg.contratante || "", o.prof)){ bloq++; continue; } // período já fechado
      try{ await save("apontamentos", { ...rateFor(emp || state.cfg.contratante || "", r.data), tipo:"auto", data:r.data, os:(r.os||"").trim(), nota:r.nota||"", tracos:(r.tracos||"").replace(/\D/g,""),
        descricao:(r.descricao||"").trim(), inicio:r.inicio, fim:r.fim, almIni:r.almIni||"", almFim:r.almFim||"", cliente:(o.unidade||"").trim(), empresa:emp,
        profissional:o.prof||"", importado:tag, criadoEm:new Date().toISOString() }); feitos++; }
      catch(err){ /* segue; o resumo no fim mostra quantas falharam */ }
      b.textContent = `Lançando ${feitos}/${total}…`;
    }
    try{ localStorage.setItem("gaap-imp-ult", JSON.stringify({prof:o.prof, unidade:o.unidade, empresa:o.empresa})); }catch(e){}
    closeModal(); state.imp = null; state.view = "horas"; state.rendered = null; render();
    toast(feitos===total ? `${feitos} ordens lançadas.` : `${feitos} de ${total} lançadas${bloq?` (${bloq} em período fechado)`:""}${total-feitos-bloq?` (${total-feitos-bloq} falharam)`:""}. Confira em Horas.`);
  }
}));
// atualiza os campos do editor de dias sem redesenhar a tela toda
document.addEventListener("input", e=>{
  const t = e.target.dataset?.imp; if(!t || !state.imp) return;
  const i = +e.target.dataset.i, d = state.imp.dias[i]; if(!d) return;
  if(t==="dia"){ d.incluir = e.target.checked; e.target.closest(".impdia")?.classList.toggle("off", !d.incluir); recalcImpN(); }
  else { d[t] = e.target.value; recalcImpN(); }
});
function recalcImpN(){
  if(!state.imp || !state.imp.ordens.length) return; const incl = state.imp.dias.filter(d=>d.incluir), prev = impDistribuir(state.imp.ordens, incl);
  const porData = {}; prev.forEach(r=>porData[r.data]=(porData[r.data]||0)+1);
  document.querySelectorAll(".impdia").forEach(el=>{ const d = state.imp.dias[+el.dataset.i]; const s = el.querySelector(".impn"); if(s) s.textContent = porData[d.data] ? `${porData[d.data]} OS` : "—"; });
}
document.addEventListener("submit", e=>{
  if(e.target.id!=="impForm") return; e.preventDefault();
  const o = state.imp, g = id => document.getElementById(id);
  o.prof = g("imp-prof").value; o.unidade = g("imp-uni").value.trim(); o.empresa = g("imp-emp").value.trim();
  o.de = g("imp-de").value; o.ate = g("imp-ate").value;
  o.padrao = {entrada:g("imp-e").value, almoco:g("imp-a").value, retorno:g("imp-r").value, saida:g("imp-s").value};
  if(!o.de || !o.ate || o.ate < o.de){ toast("Confira o período (a data final não pode ser antes da inicial)."); return; }
  o.dias = impPadraoDias();
  if(o.dias.length > 120){ toast("Período muito longo. Escolha no máximo uns 4 meses."); return; }
  openModal(impDiasHtml());
});
