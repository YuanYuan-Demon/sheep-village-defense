<template>
  <div ref="tableContainer" :style="{ maxWidth: `${tableWidth}px` }">
    <el-table-v2
      v-if="width > 0"
      :columns="columns"
      :data="data"
      :width="width"
      :height="600"
      :estimated-row-height="40"
      :fixed="width < tableWidth"
      :scrollbar-always-on="width < tableWidth"
    />
  </div>
</template>

<script setup lang="tsx">
import { useElementSize } from "@vueuse/core";
import { ElTag } from "element-plus";
import type { Column } from "element-plus";
import * as _ from "lodash-es";
import type { UnwrapRef } from "vue";

import { GlobalData } from "@/tdsheep/ado/GlobalData";
import { tr } from "@/utils/translate";

const tableWidth = 1200;
const tableContainer = ref<HTMLElement>();
const { width } = useElementSize(tableContainer);

const ownersDict = computed(() =>
  _.groupBy(
    _.flatMap(GlobalData.$_wolfAtt_Obj, (t) =>
      t.skills.map((u) => ({ skid: u.skid, lev: u.lev, owner_name: tr(t.id), owner_id: t.id }))
    ),
    "skid"
  )
);

const data = computed(() =>
  _.flatten(
    _.map(
      _.groupBy(GlobalData.$_skillAtt_Obj.monsterSkill, (t) => t.kindId),
      (t) => _.sortBy(t, "id")
    )
  ).map((t) => Object.assign({}, t, { owners: ownersDict.value[t.id] }))
);

const columns: Column[] = [
  { key: "kindId", dataKey: "kindId", title: "kindId", width: 100, align: "center" },
  { key: "id", dataKey: "id", title: "id", width: 150, align: "center" },
  { key: "name", dataKey: "name", title: "name", width: 100, align: "center" },
  {
    key: "levels",
    dataKey: "levels",
    title: "levels",
    width: 300,
    cellRenderer: ({ cellData: levels }: { cellData: any[][] }) => (
      <div>
        {levels.map((t, i) => (
          <p>
            {" "}
            {i + 1}: <code>[{t.map((u) => JSON.stringify(u)).join(", ")}]</code>
          </p>
        ))}
      </div>
    ),
  },
  {
    key: "owners",
    dataKey: "owners",
    title: "owners",
    width: 550,
    cellRenderer: ({ cellData: owners }: { cellData: ValueOf<UnwrapRef<typeof ownersDict>> }) => (
      <div class="flex flex-wrap gap-0.5">
        {owners?.map((t) => (
          <ElTag>
            <ruby>
              {t.owner_name} <rt>{t.owner_id}</rt>
            </ruby>
            <sup>{t.lev}</sup>
          </ElTag>
        ))}
      </div>
    ),
  },
];
</script>
