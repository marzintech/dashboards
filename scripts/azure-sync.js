
const fs = require('node:fs');

const ORGANIZATION = 'ISTEO';
const PROJECT = 'Torre de IA SENAI';
const EPIC_ID = 12762;
const PAT = process.env.AZURE_PAT;

const BASE_URL =
  `https://dev.azure.com/${ORGANIZATION}/${encodeURIComponent(PROJECT)}/_apis/wit/`;

async function request(path) {
  const separator = path.includes('?') ? '&' : '?';

  const response = await fetch(
    BASE_URL + path + separator + 'api-version=7.1',
    {
      headers: {
        Authorization:
          'Basic ' + Buffer.from(':' + PAT).toString('base64'),
        Accept: 'application/json'
      },
      signal: AbortSignal.timeout(30000)
    }
  );

  if (!response.ok) {
    throw new Error(`Azure HTTP ${response.status}`);
  }

  return response.json();
}

function number(value) {
  return value == null || value === '' ||
    !Number.isFinite(Number(value))
    ? null : Number(value);
}

async function main() {
  if (!PAT) throw new Error('PAT nao configurado.');

  const epic = await request(
    `workitems/${EPIC_ID}?$expand=relations`
  );

  if (
    epic.fields['System.WorkItemType'] !== 'Epic' ||
    epic.fields['System.TeamProject'] !== PROJECT
  ) {
    throw new Error('Epic ou projeto invalido.');
  }

  const items = [];
  const visited = new Set([EPIC_ID]);
  let frontier = [epic];

  while (frontier.length) {
    const children = [];
    const parents = new Map();

    for (const parent of frontier) {
      for (const relation of parent.relations || []) {
        if (
          relation.rel !==
          'System.LinkTypes.Hierarchy-Forward'
        ) continue;

        const match = relation.url.match(
          /\/workitems\/(\d+)\/?(?:\?.*)?$/
        );

        if (!match) throw new Error('Vinculo invalido.');

        const id = Number(match[1]);

        if (visited.has(id)) continue;

        visited.add(id);
        children.push(id);
        parents.set(id, parent.id);
      }
    }

    frontier = [];

    for (let i = 0; i < children.length; i += 100) {
      const ids = children.slice(i, i + 100);

      const result = await request(
        `workitems?ids=${ids.join(',')}&$expand=relations&errorPolicy=Fail`
      );

      const returned = new Map(
        result.value.map(w => [w.id, w])
      );

      for (const id of ids) {
        const w = returned.get(id);

        if (!w) {
          throw new Error(`Item ausente: ${id}`);
        }

        const f = w.fields;

        if (f['System.TeamProject'] !== PROJECT) {
          throw new Error('Item fora do projeto.');
        }

        frontier.push(w);

        items.push({
          id: w.id,
          parent: parents.get(w.id),
          type: f['System.WorkItemType'],
          title: f['System.Title'],
          state: f['System.State'] || '',
          person: f['System.AssignedTo']?.displayName || '',
          tags: String(f['System.Tags'] || '')
            .split(';').map(s => s.trim()).filter(Boolean),
          planned: number(
            f['Microsoft.VSTS.Scheduling.RemainingWork']
          ),
          actual: number(
            f['Microsoft.VSTS.Scheduling.CompletedWork']
          ),
          start:
            f['Microsoft.VSTS.Scheduling.StartDate'] || '',
          due:
            f['Microsoft.VSTS.Scheduling.TargetDate'] || ''
        });
      }
    }
  }

  const data = {
    id: EPIC_ID,
    title: epic.fields['System.Title'],
    updatedAt: new Date().toISOString(),
    items
  };

  fs.writeFileSync(
    'dados.json',
    JSON.stringify(data, null, 2)
  );

  console.log('Sincronizacao concluida com sucesso.');
  console.log(`Total de itens: ${items.length}`);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
