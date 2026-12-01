// Importador do TracOS (js/importar.js): leitura do CSV "Ordem de serviço" do TracOS e distribuição por dia.
const {test, beforeEach} = require("node:test");
const assert = require("node:assert/strict");
const {carregar} = require("./carregar");

const g = carregar(["base.js", "importar.js"], {state:{cfg:{}}});
const state = g("state"), impCsvAoa = g("impCsvAoa"), impAoaParaOrdens = g("impAoaParaOrdens"), impDistribuir = g("impDistribuir"), impJaLancada = g("impJaLancada");
const arr = x => Array.from(x);

// cabeçalho real da exportação (colunas que importam + outras que atrapalham, como "Laudos")
const CAB = ["ID","Título","Status","Ativo","Local","Responsáveis","Prioridade","Categoria","Planejamento","Laudos","Descrição","Executantes","Criado em"];
const linha = (id, titulo, status, desc, criado) => [id, titulo, status, "-", "Local", "Oficina", "1", "Corretiva", "Planejada", "-", desc, "920425 - Fulano", criado].join("\t");
const CSV = [
  CAB.join("\t"),
  linha("22921", "000002219858 - 000200187994 - ACAMPAMHA PARTIDA DA FÁBRICA.", "Concluída", "-", "2026-10-29 15:54"),
  linha("22911", "000002219831 - 000200187967 - Manutenção redutor elevador1", "Concluída", '"Trocar parafuso 3/8"" x 1""\nsegunda linha do campo"', "2026-10-29 11:15"),
  linha("22900", "000002219800 - 000200187900 - ORDEM CANCELADA", "Cancelada", "-", "2026-10-28 09:00"),
  linha("22921", "000002219858 - 000200187994 - ACAMPAMHA PARTIDA DA FÁBRICA.", "Concluída", "-", "2026-10-29 15:54")
].join("\r\n");

beforeEach(()=>{ state.ap = []; });

test("CSV com aspas, \"\" e quebra de linha dentro do campo vira as linhas certas", ()=>{
  const aoa = impCsvAoa(CSV);
  assert.equal(aoa.length, 5);
  assert.equal(aoa[2][10], 'Trocar parafuso 3/8" x 1"\nsegunda linha do campo');
});

test("lê nº da OS, nota, ID, descrição e data de criação do título do TracOS", ()=>{
  const o = impAoaParaOrdens(impCsvAoa(CSV));
  assert.equal(o.length, 2); // a cancelada e a repetida ficam de fora
  assert.equal(o[0].os, "2219858");
  assert.equal(o[0].nota, "200187994");
  assert.equal(o[0].tracos, "22921");
  assert.equal(o[0].descricao, "ACAMPAMHA PARTIDA DA FÁBRICA.");
  assert.equal(o[0].criado, "2026-10-29");
  assert.equal(o[1].os, "2219831");
});

test("o controle de ordens do próprio app (ORDEM, ID TRACTIAN, ..., DESCRIÇÃO) continua lendo", ()=>{
  const aoa = [["ORDEM","ID TRACTIAN","DIA","DATA","INÍCIO","FIM","DESCRIÇÃO"], ["2217156","21965","segunda","21/09/2026","07:00","09:00","VERIFICAR SUGADOR"]];
  const o = impAoaParaOrdens(aoa);
  assert.equal(o[0].os, "2217156"); assert.equal(o[0].tracos, "21965"); assert.equal(o[0].descricao, "VERIFICAR SUGADOR");
});

test("ordem já lançada para o profissional (mesmo nº da OS) é reconhecida; de outro profissional, não", ()=>{
  state.ap = [{os:"2219067", profissional:"ANTÔNIO FABIANO", tracos:"22479"}, {os:"2219858", profissional:"OUTRO"}];
  assert.equal(impJaLancada({os:"2219067", tracos:"22656"}, "ANTÔNIO FABIANO", state.ap), true);
  assert.equal(impJaLancada({os:"2219858", tracos:"22921"}, "ANTÔNIO FABIANO", state.ap), false);
  assert.equal(impJaLancada({os:"2219858", tracos:"22921"}, "OUTRO", state.ap), true);
});

const util = d => ({data:d, entrada:"07:00", almoco:"12:00", retorno:"13:00", saida:"16:00"});
const sab = d => ({data:d, entrada:"07:00", almoco:"", retorno:"", saida:"11:00"});

test("nenhuma ordem cai antes do dia em que foi criada", ()=>{
  const ordens = [{os:"1", criado:"2026-10-23"}, {os:"2", criado:"2026-10-23"}, {os:"3", criado:"2026-10-23"}];
  const r = arr(impDistribuir(ordens, [util("2026-10-21"), util("2026-10-22"), util("2026-10-23")]));
  assert.equal(r.length, 3);
  assert.ok(r.every(x=>x.data === "2026-10-23" && !x.antes));
});

test("ordem criada depois do último dia é lançada no último dia e fica marcada", ()=>{
  const r = arr(impDistribuir([{os:"1", criado:"2026-10-30"}], [util("2026-10-21")]));
  assert.equal(r.length, 1); assert.equal(r[0].antes, true);
});

test("caso real (22 ordens de 21/10 a 31/10): mesma divisão feita na mão, sem ordem antes da criação", ()=>{
  const criadas = [["2026-10-20",2],["2026-10-21",1],["2026-10-22",4],["2026-10-23",2],["2026-10-26",2],["2026-10-27",2],["2026-10-28",3],["2026-10-29",6]];
  let n = 2219000; const ordens = [];
  criadas.forEach(([c, q])=>{ for(let i=0;i<q;i++) ordens.push({os:String(n++), criado:c}); });
  const dias = [util("2026-10-21"),util("2026-10-22"),util("2026-10-23"),sab("2026-10-24"),util("2026-10-26"),util("2026-10-27"),util("2026-10-28"),util("2026-10-29"),util("2026-10-30"),sab("2026-10-31")];
  const r = arr(impDistribuir(ordens, dias));
  assert.equal(r.length, 22);
  assert.ok(r.every(x=>!x.antes));
  const porDia = dias.map(d=>r.filter(x=>x.data===d.data).length);
  assert.deepEqual(porDia, [2,3,2,1,3,2,3,2,3,1]);
});
