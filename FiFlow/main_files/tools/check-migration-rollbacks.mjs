// Check de migrações para o CI (ver FiFlow/.github/workflows/fiflow-ci.yml).
//
// Regra: toda migração SQL NOVA (arquivo adicionado no PR/push) precisa de
// um rollback correspondente ao lado:
//   supabase/migrations/<nome>.sql           -> migração
//   supabase/migrations/<nome>.rollback.sql  -> rollback da mesma migração
//
// Uso:
//   node tools/check-migration-rollbacks.mjs <arquivos adicionados...>
//     Falha (exit 1) se algum .sql adicionado não tiver .rollback.sql
//     presente na árvore, ou se algum arquivo de migração/rollback
//     adicionado estiver vazio.
//
//   node tools/check-migration-rollbacks.mjs --report-legacy
//     Só relatório: lista as migrações antigas sem rollback (anteriores a
//     esta regra — ficam grandfathered, não reprovam) e sai com exit 0.
//
// Caminhos são relativos à raiz do repositório (como o git diff entrega).
import fs from 'node:fs';
import path from 'node:path';

const MIGRATIONS_DIR = 'FiFlow/main_files/supabase/migrations';
const isMigration = (p) => p.startsWith(`${MIGRATIONS_DIR}/`) && p.endsWith('.sql');
const isRollback = (p) => p.endsWith('.rollback.sql');
const rollbackOf = (p) => p.replace(/\.sql$/, '.rollback.sql');
const migrationOf = (p) => p.replace(/\.rollback\.sql$/, '.sql');

function nonEmpty(file) {
  try {
    return fs.readFileSync(file, 'utf8').trim().length > 0;
  } catch {
    return false;
  }
}

const args = process.argv.slice(2);

if (args.includes('--report-legacy')) {
  const dir = path.resolve(MIGRATIONS_DIR);
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.sql')) : [];
  const legacy = files.filter((f) => !isRollback(f) && !files.includes(f.replace(/\.sql$/, '.rollback.sql')));
  if (legacy.length > 0) {
    console.log('Migrações anteriores à regra, ainda sem rollback (relatório apenas):');
    for (const f of legacy) console.log(`  - ${f}`);
  } else {
    console.log('Todas as migrações têm rollback correspondente.');
  }
  process.exit(0);
}

const added = args.filter(isMigration);
const failures = [];

for (const file of added) {
  if (!nonEmpty(file)) failures.push(`${file}: arquivo de migração vazio ou ilegível`);
  if (isRollback(file)) {
    if (!nonEmpty(migrationOf(file)) && !added.includes(migrationOf(file))) {
      failures.push(`${file}: rollback sem a migração correspondente (${migrationOf(file)})`);
    }
    continue;
  }
  const rb = rollbackOf(file);
  if (!added.includes(rb) && !fs.existsSync(rb)) {
    failures.push(`${file}: falta o rollback correspondente (${rb})`);
  } else if (!nonEmpty(rb) && !added.includes(rb)) {
    failures.push(`${rb}: rollback vazio`);
  }
  if (added.includes(rb) && !nonEmpty(rb)) {
    failures.push(`${rb}: rollback adicionado está vazio`);
  }
}

if (failures.length > 0) {
  console.error('Check de migrações reprovado:');
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log(added.length > 0
  ? `Check de migrações ok (${added.length} arquivo(s) SQL adicionado(s), todos com rollback).`
  : 'Check de migrações ok (nenhum arquivo SQL adicionado).');
