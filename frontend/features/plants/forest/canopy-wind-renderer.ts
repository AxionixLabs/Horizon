import { leafSurfaceCoefficients,type LeafClimate } from "./leaf-surface.js";
import { windShift } from "./wind-temporal.js";
import { WIND_REGIONS,WIND_VERTEX,WIND_FRAGMENT } from "./canopy-wind-field.js";
export interface WindFrame {time:number;rain:number;seed:number;blend?:number;surface?:LeafClimate;gust:readonly [number,number,number,number]}

/** 低功耗 WebGL 单次绘制；任何初始化失败交还原画，不破坏业务层。 */
export function createCanopyWindRenderer(canvas:HTMLCanvasElement,artwork:HTMLCanvasElement){
  let candidate:WebGLRenderingContext|null;
  try{
    candidate=canvas.getContext("webgl",{alpha:false,antialias:false,depth:false,stencil:false,powerPreference:"low-power",failIfMajorPerformanceCaveat:true});
    if(!candidate||!(candidate.getShaderPrecisionFormat(candidate.FRAGMENT_SHADER,candidate.HIGH_FLOAT)?.precision))return null;
  }catch{return null;}
  const gl=candidate;
  const shaders:WebGLShader[]=[];
  let program:WebGLProgram|null=null,buffer:WebGLBuffer|null=null,texture:WebGLTexture|null=null;
  let disposed=false;
  const dispose=()=>{
    if(disposed)return;disposed=true;
    if(texture)gl.deleteTexture(texture);
    if(buffer)gl.deleteBuffer(buffer);
    if(program)gl.deleteProgram(program);
    shaders.forEach(shader=>gl.deleteShader(shader));
  };
  try{
    const compile=(type:number,source:string)=>{
      const shader=gl.createShader(type);if(!shader)throw Error("wind shader unavailable");
      shaders.push(shader);gl.shaderSource(shader,source);gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error("wind shader compilation failed");
      return shader;
    };
    program=gl.createProgram();if(!program)throw Error("wind program unavailable");
    gl.attachShader(program,compile(gl.VERTEX_SHADER,WIND_VERTEX));gl.attachShader(program,compile(gl.FRAGMENT_SHADER,WIND_FRAGMENT));
    gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error("wind program link failed");
    gl.useProgram(program);
    buffer=gl.createBuffer();texture=gl.createTexture();if(!buffer||!texture)throw Error("wind allocation failed");
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
    const position=gl.getAttribLocation(program,"position");if(position<0)throw Error("wind position unavailable");
    gl.enableVertexAttribArray(position);gl.vertexAttribPointer(position,2,gl.FLOAT,false,0,0);
    gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,artwork);
    gl.uniform1i(gl.getUniformLocation(program,"artwork"),0);
    const shifts=gl.getUniformLocation(program,"shifts[0]"),surfaces=gl.getUniformLocation(program,"surfaces[0]");
    gl.viewport(0,0,canvas.width,canvas.height);
    if(gl.getError()!==gl.NO_ERROR)throw Error("wind texture unavailable");
    const vectors=new Float32Array(WIND_REGIONS.length*2),materials=new Float32Array(WIND_REGIONS.length*4);
    return {dispose,draw(frame:WindFrame){
      if(disposed||gl.isContextLost())return false;
      WIND_REGIONS.forEach((region,i)=>{const [x,y]=windShift(region,frame),[darken,sheen,transmission,diffuse]=leafSurfaceCoefficients(frame.surface,region,x,frame.blend);vectors[i*2]=x;vectors[i*2+1]=y;materials[i*4]=darken;materials[i*4+1]=sheen;materials[i*4+2]=transmission;materials[i*4+3]=diffuse;});
      gl.uniform2fv(shifts,vectors);gl.uniform4fv(surfaces,materials);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
      return !gl.isContextLost();
    }};
  }catch{dispose();return null;}
}
