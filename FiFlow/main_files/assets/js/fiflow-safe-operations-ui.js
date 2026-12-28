// FiFlow — UI de operações seguras (Categorias e regras).
// Prévia numerada recontada no servidor → confirmação digitada com o número
// → aplicar/apagar com snapshot → restaurar lote. Nada aqui executa sem a
// confirmação escrita da consequência. Menos é mais: um painel, três ações.
(function () {
  'use strict';
  if (typeof document === 'undefined') return;

  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }
  function brl(v) {
    return (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }
  function num(v) { return (Number(v) || 0).toLocaleString('pt-BR'); }
  function pct(v) { return `${Math.round((Number(v) || 0) * 100)}%`; }

  async function api(body) {
    const token = window.FiFlowSupabaseAuth?.getToken?.() ||
      localStorage.getItem('fiflow_access_token');
    const res = await fetch('/api/transactions/safe-ops', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erro ${res.status}`);
    return data;
  }

  function mount() {
    const main = document.querySelector('main');
    if (!main || document.getElementById('fiflow-safe-ops')) return;
    const section = document.createElement('section');
    section.id = 'fiflow-safe-ops';
    section.className = 'mt-6 rounded-2xl border border-bgray-200 bg-white p-5 dark:border-darkblack-400 dark:bg-darkblack-600';
    section.innerHTML = `
      <h2 class="text-base font-bold text-bgray-900 dark:text-white">Organização segura em massa</h2>
      <p class="mt-1 text-sm text-bgray-600 dark:text-bgray-50">
        Primeiro a prévia numerada (recontada no servidor, nada muda). Depois, só com a sua
        confirmação digitada. Toda aplicação guarda snapshot e pode ser desfeita por lote.
        Antes de aplicar ou apagar, baixe seu export de dados (LGPD) em Configurações.
      </p>
      <div class="mt-4 flex flex-wrap gap-2">
        <button type="button" id="fso-preview-recat" class="rounded-lg bg-success-300 px-4 py-2 text-sm font-semibold text-white">Recategorizar específicas — ver prévia</button>
        <button type="button" id="fso-preview-delete" class="rounded-lg border border-red-300 px-4 py-2 text-sm font-semibold text-red-600 dark:border-red-400">Apagar lançamentos manuais — ver prévia</button>
        <button type="button" id="fso-list-batches" class="rounded-lg border border-bgray-300 px-4 py-2 text-sm font-semibold dark:border-darkblack-400">Histórico de lotes e restauração</button>
      </div>
      <p class="mt-2 text-xs text-bgray-500 dark:text-bgray-50">
        Ferramentas avançadas — você não precisa delas para começar. "Apagar" é sempre
        soft-delete restaurável por lote e nunca inclui lançamentos vindos do Open Finance.
        Nada acontece sem a prévia e a sua confirmação digitada.
      </p>
      <div id="fso-output" class="mt-4 text-sm" aria-live="polite"></div>`;
    main.appendChild(section);

    const out = section.querySelector('#fso-output');
    const busy = (msg) => { out.innerHTML = `<p>${esc(msg)}</p>`; };
    const fail = (err) => { out.innerHTML = `<p class="font-semibold text-red-600">${esc(err.message)}</p>`; };

    section.querySelector('#fso-preview-recat').addEventListener('click', async () => {
      busy('Recontando no servidor…');
      try {
        const { preview } = await api({ action: 'preview-recategorization', includeItems: true });
        const itemLine = (i) =>
          `<li>${esc(i.date || '')} · ${esc(i.description)} — ${esc(i.from)} → <strong>${esc(i.to)}</strong> ` +
          `(${pct(i.confidence)}, ${esc(i.source || '')}, ${brl(i.amount)}) — ${esc(i.justification || '')}</li>`;
        const rows = (list) => list.map((r) =>
          `<tr><td class="py-1 pr-3">${esc(r.from)} → <strong>${esc(r.to)}</strong></td>` +
          `<td class="py-1 pr-3 text-right">${num(r.count)}</td>` +
          `<td class="py-1 pr-3 text-right">${brl(r.absoluteTotal)}</td>` +
          `<td class="py-1 text-right">${pct(r.minConfidence)}–${pct(r.maxConfidence)}</td></tr>` +
          ((r.items || []).length
            ? `<tr><td colspan="4" class="pb-2"><details><summary class="cursor-pointer">Ver ${num(r.items.length)} item(ns) deste grupo</summary>` +
              `<ul class="list-disc pl-5">${r.items.map(itemLine).join('')}</ul></details></td></tr>`
            : '')).join('');
        const sugg = preview.suggestions.items || [];
        out.innerHTML = `
          <h3 class="font-bold">Prévia de recategorização — nada foi alterado</h3>
          ${preview.scope ? `<p class="mt-1">${esc(preview.scope.label)}</p>` : ''}
          ${preview.baseFingerprint ? `<p class="mt-1">Versão da base: <code>${esc(preview.baseFingerprint)}</code> — se a base mudar (sync/outra aba), a aplicação é recusada e a prévia precisa ser refeita.</p>` : ''}
          <ul class="mt-2 list-disc pl-5">
            <li>Total analisado: <strong>${num(preview.totalAnalyzed)}</strong></li>
            <li>Categoria manual preservada (nunca recategoriza): <strong>${num(preview.preservedManualCategory.count)}</strong> (${brl(preview.preservedManualCategory.absoluteTotal)})</li>
            <li>Perguntas / Identificar (sem chute): <strong>${num(preview.identificationQuestions.count)}</strong></li>
            <li>Já corretos, inalterados: <strong>${num(preview.unchanged.count)}</strong></li>
            <li>Específicas para aplicar (confiança ≥ 85%): <strong>${num(preview.apply.count)}</strong> (${brl(preview.apply.absoluteTotal)})</li>
            <li>Sugestões (55–85%, só se você selecionar): <strong>${num(preview.suggestions.count)}</strong> (${brl(preview.suggestions.absoluteTotal)})</li>
            <li>Fila estrutural — empréstimo liberado/resgate/aplicação (natureza, fora da IA e desta aplicação): <strong>${num(preview.structuralQueue?.count || 0)}</strong> (${brl(preview.structuralQueue?.absoluteTotal || 0)})</li>
          </ul>
          ${preview.apply.byFromTo.length ? `<table class="mt-3 w-full"><thead><tr><th class="text-left">De → Para</th><th class="text-right">Qtd</th><th class="text-right">Total</th><th class="text-right">Confiança</th></tr></thead><tbody>${rows(preview.apply.byFromTo)}</tbody></table>` : ''}
          ${sugg.length ? `<h4 class="mt-4 font-bold">Sugestões — selecione explicitamente</h4>
            <div class="mt-2 max-h-64 overflow-auto">${sugg.map((i) =>
              `<label class="flex gap-2 py-1"><input type="checkbox" class="fso-sugg" value="${esc(i.id)}">
               <span>${esc(i.description)}: ${esc(i.from)} → <strong>${esc(i.to)}</strong> (${pct(i.confidence)}, ${brl(Math.abs(i.amount))}) — ${esc(i.justification)}</span></label>`).join('')}</div>` : ''}
          <p class="mt-4">Consequência: aplicar muda a categoria de
            <strong id="fso-recat-count">${num(preview.apply.count)}</strong> lançamento(s) para categorias
            específicas, grava a camada real do motor (não vira "manual") e guarda snapshot para desfazer.
            Para confirmar, digite <strong id="fso-recat-expected">${esc(preview.confirmationText)}</strong>
            (o número soma as sugestões selecionadas):</p>
          <div class="mt-2 flex flex-wrap gap-2">
            <input id="fso-recat-confirm" class="rounded-lg border px-3 py-2 dark:bg-darkblack-500" placeholder="APLICAR N" autocomplete="off">
            <button type="button" id="fso-apply-recat" class="rounded-lg bg-success-300 px-4 py-2 font-semibold text-white">Aplicar específicas</button>
          </div>`;
        const updateExpected = () => {
          const sel = out.querySelectorAll('.fso-sugg:checked').length;
          const total = preview.apply.count + sel;
          out.querySelector('#fso-recat-count').textContent = num(total);
          out.querySelector('#fso-recat-expected').textContent = `APLICAR ${total}`;
        };
        out.querySelectorAll('.fso-sugg').forEach((c) => c.addEventListener('change', updateExpected));
        // Chave estável desta prévia: retry do mesmo clique é idempotente;
        // prévia nova (mesmo com itens iguais) ganha chave nova.
        const idempotencyKey = `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        out.querySelector('#fso-apply-recat').addEventListener('click', async () => {
          try {
            const suggestionIds = [...out.querySelectorAll('.fso-sugg:checked')].map((c) => c.value);
            const r = await api({
              action: 'apply-recategorization',
              confirmationText: out.querySelector('#fso-recat-confirm').value.trim(),
              baseFingerprint: preview.baseFingerprint,
              previewDigest: preview.previewDigest,
              idempotencyKey,
              suggestionIds
            });
            out.innerHTML = `<p class="font-semibold">Aplicado: ${num(r.appliedCount)} lançamento(s). ` +
              `Lote <code>${esc(r.batchId || '-')}</code> guardado para restauração em "Histórico de lotes e restauração". ` +
              `Recarregue a página para ver os novos números.</p>`;
          } catch (err) { fail(err); }
        });
      } catch (err) { fail(err); }
    });

    section.querySelector('#fso-preview-delete').addEventListener('click', async () => {
      busy('Recontando baldes no servidor…');
      try {
        const { preview } = await api({ action: 'preview-deletion' });
        const order = ['manual_definite', 'ofx_csv', 'ai_created', 'ambiguous_legacy', 'pluggy_protected'];
        out.innerHTML = `
          <h3 class="font-bold">Prévia de limpeza por origem — nada foi apagado</h3>
          <p class="mt-1">Total analisado: <strong>${num(preview.totalAnalyzed)}</strong> ·
             já apagados (soft-delete): <strong>${num(preview.alreadySoftDeleted)}</strong>.
             ${preview.baseFingerprint ? `Versão da base: <code>${esc(preview.baseFingerprint)}</code>.` : ''}
             ${preview.scope ? esc(preview.scope.label) : ''}
             Categoria manual não é origem manual: lançamento Pluggy com categoria manual
             está no balde protegido.</p>
          <div class="mt-3 space-y-3">${order.map((key) => {
            const b = preview.buckets[key];
            const period = b.period.from ? `${esc(b.period.from)} a ${esc(b.period.to)}` : '—';
            const accounts = b.accounts.map((a) => `${esc(a.accountName)} (${num(a.count)})`).join(', ') || '—';
            const tops = b.topDescriptions.map((d) => `${esc(d.description)} ×${num(d.count)}`).join('; ') || '—';
            return `<div class="rounded-xl border p-3 dark:border-darkblack-400">
              <label class="flex items-start gap-2">
                <input type="checkbox" class="fso-bucket mt-1" value="${esc(key)}"
                  ${key === 'manual_definite' ? 'checked' : ''} ${b.deletable ? '' : 'disabled'}>
                <span><strong>${esc(b.label)}</strong> — ${num(b.count)} lançamento(s),
                  soma com sinal ${brl(b.signedTotal)}, absoluta ${brl(b.absoluteTotal)}<br>
                  Período: ${period}<br>Contas: ${accounts}<br>Principais descrições: ${tops}
                  ${b.requiresExplicitSelection && b.deletable ? '<br><em>Só entra se você marcar explicitamente.</em>' : ''}
                </span></label></div>`;
          }).join('')}</div>
          <p class="mt-4">Consequência: soft-delete restaurável dos baldes marcados
            (<strong id="fso-del-count">0</strong> lançamento(s)); some de seletores, Radar,
            contas a pagar, parcelamentos e Copiloto, mas fica guardado com snapshot.
            Pluggy nunca entra. Para confirmar, digite <strong id="fso-del-expected">APAGAR 0</strong>:</p>
          <div class="mt-2 flex flex-wrap gap-2">
            <input id="fso-del-confirm" class="rounded-lg border px-3 py-2 dark:bg-darkblack-500" placeholder="APAGAR N" autocomplete="off">
            <button type="button" id="fso-apply-delete" class="rounded-lg bg-red-600 px-4 py-2 font-semibold text-white">Apagar (soft-delete)</button>
          </div>`;
        const updateExpected = () => {
          const total = [...out.querySelectorAll('.fso-bucket:checked')]
            .reduce((s, c) => s + preview.buckets[c.value].count, 0);
          out.querySelector('#fso-del-count').textContent = num(total);
          out.querySelector('#fso-del-expected').textContent = `APAGAR ${total}`;
        };
        out.querySelectorAll('.fso-bucket').forEach((c) => c.addEventListener('change', updateExpected));
        updateExpected();
        out.querySelector('#fso-apply-delete').addEventListener('click', async () => {
          try {
            const buckets = [...out.querySelectorAll('.fso-bucket:checked')].map((c) => c.value);
            const r = await api({
              action: 'soft-delete',
              confirmationText: out.querySelector('#fso-del-confirm').value.trim(),
              baseFingerprint: preview.baseFingerprint,
              buckets
            });
            out.innerHTML = `<p class="font-semibold">Soft-delete feito: ${num(r.deletedCount)} lançamento(s). ` +
              `Lote <code>${esc(r.batchId || '-')}</code> restaurável em "Histórico de lotes e restauração". ` +
              `Recarregue a página para ver os novos números.</p>`;
          } catch (err) { fail(err); }
        });
      } catch (err) { fail(err); }
    });

    section.querySelector('#fso-list-batches').addEventListener('click', async () => {
      busy('Carregando lotes…');
      try {
        const { batches } = await api({ action: 'list-batches' });
        if (!batches.length) {
          out.innerHTML = '<p>Nenhum lote de operação segura ainda. Snapshots aparecem aqui após aplicar/apagar.</p>';
          return;
        }
        out.innerHTML = `<h3 class="font-bold">Lotes (snapshot nunca é apagado automaticamente)</h3>
          <div class="mt-2 space-y-2">${batches.map((b) => `
            <div class="flex flex-wrap items-center gap-2 rounded-xl border p-3 dark:border-darkblack-400">
              <span class="flex-1"><code>${esc(b.batchId)}</code> · ${esc(b.type)} ·
                ${num(b.itemCount)} item(ns) · ${esc(String(b.createdAt || '').slice(0, 19).replace('T', ' '))}
                ${b.restoredAt ? `· restaurado em ${esc(String(b.restoredAt).slice(0, 19).replace('T', ' '))}` : ''}</span>
              <input class="fso-restore-confirm rounded-lg border px-2 py-1 dark:bg-darkblack-500"
                placeholder="RESTAURAR" data-batch="${esc(b.batchId)}" autocomplete="off">
              <button type="button" class="fso-restore rounded-lg border px-3 py-1 font-semibold"
                data-batch="${esc(b.batchId)}">Restaurar lote</button>
            </div>`).join('')}</div>
          <p class="mt-2">Restaurar devolve o lote inteiro à imagem anterior. Digite RESTAURAR ao lado do lote.</p>`;
        out.querySelectorAll('.fso-restore').forEach((btn) => btn.addEventListener('click', async () => {
          try {
            const input = out.querySelector(`.fso-restore-confirm[data-batch="${CSS.escape(btn.dataset.batch)}"]`);
            const r = await api({
              action: 'restore-batch', batchId: btn.dataset.batch,
              confirmationText: input.value.trim()
            });
            out.innerHTML = `<p class="font-semibold">Lote restaurado: ${num(r.restoredCount)} item(ns)` +
              `${r.missingCount ? `, ${num(r.missingCount)} não encontrado(s)` : ''}. Recarregue a página.</p>`;
          } catch (err) { fail(err); }
        }));
      } catch (err) { fail(err); }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
