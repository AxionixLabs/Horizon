import { CANOPY_ART,CANOPY_SITES } from "./illustration-layout.js";
import { FOREST_VIEW,type PlantingSiteId } from "./composition.js";
import { embeddedPlantFrame } from "./illustration-botanical.js";

type Point=readonly [number,number];
/** 按已确认原画的叶缘人工标定。仅遮挡样本，不绘制或修改背景像素。
 * 换图必须重新标定；禁止用于裸土、溪流或生产旧投影。
 */
export const OCCLUSION_ART_BLOB= "3a9d76a4726e8f8b0ea48459ac967ef5fef4363c";
export const CANOPY_OCCLUSION={
  "fern-bank":[[[183,448],[192,461],[199,470],[197,447],[198,432],[204,448],[207,465],[217,437],[216,451],[212,468],[229,455],[237,448],[231,461],[218,470],[205,478],[193,474]]],
  "morning-bank":[[[398,406],[411,410],[422,419],[431,427],[446,431],[439,435],[424,431],[411,423]],[[408,430],[415,422],[425,417],[435,418],[423,423],[418,432],[412,437]]],
  "light-bank":[[[727,421],[737,420],[747,425],[753,432],[749,438],[741,432],[733,428]],[[748,440],[758,430],[767,426],[776,426],[767,433],[758,440],[753,445]]],
  "moss-bank":[[[988,471],[1004,468],[1025,467],[1043,473],[1057,486],[1043,489],[1024,483],[1007,481],[994,479]]],
  "near-left":[[[314,538],[333,539],[348,545],[367,551],[388,560],[371,562],[348,555],[331,549]],[[338,556],[357,554],[374,557],[394,569],[378,570],[359,565],[345,562]]],
  "near-right":[[[793,563],[809,546],[821,537],[833,530],[827,543],[818,553],[809,564],[801,570]],[[819,572],[834,560],[850,555],[864,553],[856,560],[843,565],[831,575]]],
} as const satisfies Record<PlantingSiteId,readonly (readonly Point[])[]>;

export function canopyOcclusion(id:PlantingSiteId){
  const site=CANOPY_SITES.find(s=>s.id===id);
  if(!site||CANOPY_ART.gitBlob!==OCCLUSION_ART_BLOB)throw new Error("林下遮挡标定与原画不一致");
  const frame=embeddedPlantFrame(site);
  return {id,frame,polygons:CANOPY_OCCLUSION[id].map(points=>points.map(([x,y])=>x+","+y).join(" ")),
    fadeStart:.80,fadeEnd:.99};
}
/** 有界遮挡几何、素材身份与投影门禁；视觉叶缘仍需人工验收。 */
export function assertCanopyOcclusion(){
  if(CANOPY_ART.gitBlob!==OCCLUSION_ART_BLOB||Object.keys(CANOPY_OCCLUSION).length!==CANOPY_SITES.length)throw new Error("林下遮挡版本无效");
  for(const site of CANOPY_SITES){
    const {frame}=canopyOcclusion(site.id);
    for(const points of CANOPY_OCCLUSION[site.id]){
      if(points.length<3||points.some(([x,y])=>!Number.isFinite(x)||!Number.isFinite(y)||x<0||x>FOREST_VIEW.width||y<0||y>FOREST_VIEW.height))throw new Error("叶缘超出场景");
      const xs=points.map(p=>p[0]),ys=points.map(p=>p[1]);
      if(Math.max(...xs)<=frame.x||Math.min(...xs)>=frame.x+frame.width||Math.max(...ys)<=frame.y||Math.min(...ys)>=frame.y+frame.height||Math.min(...ys)<frame.y+frame.height*.50)throw new Error("遮挡未落在植株下半部");
    }
  }
}
