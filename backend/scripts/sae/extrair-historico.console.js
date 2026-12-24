// Extração do Histórico Escolar do SAE (Mhund) — SÓ LEITURA.
// Como usar: entre no SAE, abra Acadêmico › Lançamentos › Notas › Anos Anteriores › Histórico Escolar,
// aperte F12 › Console, cole este arquivo inteiro e aperte Enter.
// Ao terminar, o navegador baixa "sae_historico.json". Copie para backend/import/.
// Só usa telas de consulta (ListaHistoricoAluno, FormCurso para ler os campos, GetNotasDoCurso). Não grava nada.
(async () => {
  const ATE = 4200;          // maior código de aluno a varrer
  const PARALELO = 3;        // consultas ao mesmo tempo (baixo para não pesar o SAE)
  const post = async (rota, body) => {
    for (let t = 0; t < 3; t++) {
      try {
        const r = await fetch('/HistoricoEscolarCR/' + rota, { method: 'POST', body: new URLSearchParams(body), headers: { 'X-Requested-With': 'XMLHttpRequest' } });
        if (r.ok) return await r.text();
      } catch (e) { /* tenta de novo */ }
      await new Promise((s) => setTimeout(s, 1000));
    }
    throw new Error(`${rota} ${JSON.stringify(body)}`);
  };
  const linhas = (html, sel) => [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll(sel)].map((tr) => [...tr.children].map((c) => c.innerText.trim()));
  const num = (v) => { const t = String(v ?? '').trim().replace(/\./g, '').replace(',', '.'); return t === '' || Number.isNaN(Number(t)) ? null : Number(t); };
  const iso = (v) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(String(v ?? '').trim()); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };
  const txt = (v) => (v === null || v === undefined ? '' : String(v).trim());
  const form = (resp) => {
    const j = JSON.parse(resp);
    const d = new DOMParser().parseFromString(j.View || '', 'text/html');
    const v = (id) => d.getElementById(id)?.value ?? '';
    const res = d.getElementById('ddlResultado');
    return {
      resultado_codigo: res ? res.value : '', resultado: res ? (res.options[res.selectedIndex]?.text || '').trim() : '',
      resultado_especifico: v('ResultadoEspecifico'), frequencia: v('Frequencia'), data_ingresso: v('DataRequerimento'), data_resultado: v('DataResultado'),
      serie_especifica: v('DescrSerie'), ch_h: d.querySelectorAll('#CargaHoraria')[0]?.value ?? '', ch_min: v('CargaHorariaMin'),
      escola: v('escolaDescricao'), obs_fundamental: v('ObsEnsinoFundamental'), obs_medio: v('ObsEnsinoMedio'), obs_geral: v('ObsGeral'),
    };
  };
  const saida = []; const erros = []; let feitos = 0;
  const fila = Array.from({ length: ATE }, (_, i) => i + 1);
  const t0 = Date.now();
  const worker = async () => {
    while (fila.length) {
      const id = fila.shift();
      try {
        const cursos = linhas(await post('ListaHistoricoAluno', { alunoId: id }), 'tbody tr').filter((r) => r.length >= 11 && /^\d+$/.test(r[0]));
        if (cursos.length) {
          const aluno = { codigo_aluno: id, cursos: [] };
          for (const [hid, ano, resLista, serie, , curso, fase, nivel, escolaLista, chLista] of cursos) {
            let f = {};
            try { f = form(await post('FormCurso', { HistaluId: hid, AlunoId: id })); } catch (e) { erros.push(`curso ${hid}: ${e.message}`); }
            const notas = linhas(await post('GetNotasDoCurso', { HistaluId: hid, AlunoId: id, Ano: ano, CursoId: curso, FaseCurso: fase }), 'tr')
              .filter((r) => r.length >= 12 && /^\d+$/.test(r[0]))
              .map(([notaId, cod, disc, nota, ch, chMin, fh, fhMin, , origem, area, grupo]) => ({
                id_sae: +notaId, materia_sae: num(cod), disciplina: txt(disc), nota: txt(nota),
                ch_h: num(ch) ?? 0, ch_min: num(chMin) ?? 0, faltas_h: num(fh), faltas_min: num(fhMin), origem: txt(origem), area: txt(area), grupo_formativo: txt(grupo),
              }));
            aluno.cursos.push({
              id_sae: +hid, ano: +ano, resultado_codigo: txt(f.resultado_codigo), resultado: txt(f.resultado) || resLista, resultado_lista: resLista,
              resultado_especifico: txt(f.resultado_especifico), frequencia: num(f.frequencia), data_ingresso: iso(f.data_ingresso), data_resultado: iso(f.data_resultado),
              serie, serie_especifica: txt(f.serie_especifica), nivel_ensino: nivel, escola: txt(f.escola) || escolaLista,
              curso_sae: num(curso), fase_sae: fase, carga_horaria_h: num(f.ch_h) ?? num(chLista) ?? 0, carga_horaria_min: num(f.ch_min) ?? 0,
              obs_fundamental: txt(f.obs_fundamental), obs_medio: txt(f.obs_medio), obs_geral: txt(f.obs_geral), notas,
            });
          }
          saida.push(aluno);
        }
      } catch (e) { erros.push(`aluno ${id}: ${e.message}`); }
      if (++feitos % 100 === 0) console.log(`Histórico SAE: ${feitos}/${ATE} códigos · ${saida.length} alunos com histórico · ${erros.length} erros · ${Math.round((Date.now() - t0) / 1000)}s`);
    }
  };
  await Promise.all(Array.from({ length: PARALELO }, worker));
  saida.sort((a, b) => a.codigo_aluno - b.codigo_aluno);
  const arq = { gerado_em: new Date().toISOString(), alunos: saida.length, cursos: saida.reduce((t, a) => t + a.cursos.length, 0), notas: saida.reduce((t, a) => t + a.cursos.reduce((s, c) => s + c.notas.length, 0), 0), erros, dados: saida };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(arq)], { type: 'application/json' }));
  a.download = 'sae_historico.json'; a.click();
  console.log(`Pronto: ${arq.alunos} alunos, ${arq.cursos} cursos, ${arq.notas} notas, ${erros.length} erros. Arquivo sae_historico.json baixado.`);
  if (erros.length) console.warn(erros);
})();
