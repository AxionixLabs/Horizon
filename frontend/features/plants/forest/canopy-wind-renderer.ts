import { WIND_VERTEX,WIND_FRAGMENT } from "./canopy-wind-field.js";
export interface WindFrame {time:number;rain:number;direct:number;seed:number;blend?:number;gust:readonly [number,number,number,number]}

/** 低功耗 WebGL 单次绘制；任何初始化失败交还原画，不破坏业务层。 */
export function createCanopyWindRenderer(canvas:HTMLCanvasElement,artwork:HTMLCanvasElement){
  let gl:WebGLRenderingContext|null;
  try{gl=canvas.getContext("webgl",{alpha:false,antialias:false,depth:false,stencil:false,powerPreference:"low-power",failIfMajorPerformanceCaveat:true});}catch{return null;}
  if(!gl||!(gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER,gl.HIGH_FLOAT)?.precision))return null;
  const context=gl;
  const shaders:WebGLShader[]=[];
  let program:WebGLProgram|null=null,buffer:WebGLBuffer|null=null,texture:WebGLTexture|null=null;
  let disposed=false;
  const dispose=()=>{
    if(disposed)return;disposed=true;
    if(texture)context.deleteTexture(texture);
    if(buffer)context.deleteBuffer(buffer);
    if(program)context.deleteProgram(program);
    shaders.forEach(shader=>context.deleteShader(shader));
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
    const climate=gl.getUniformLocation(program,"climate"),gust=gl.getUniformLocation(program,"gust"),seed=gl.getUniformLocation(program,"phaseSeed");
    gl.viewport(0,0,canvas.width,canvas.height);
    if(gl.getError()!==gl.NO_ERROR)throw Error("wind texture unavailable");
    return {dispose,draw(frame:WindFrame){
      if(disposed||context.isContextLost())return false;
      context.uniform4f(climate,frame.time,frame.rain,frame.direct,frame.blend??1);
      context.uniform4f(gust,...frame.gust);context.uniform1f(seed,frame.seed);
      context.drawArrays(context.TRIANGLE_STRIP,0,4);
      return !context.isContextLost();
    }};
  }catch{dispose();return null;}
}
