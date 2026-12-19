const secs = +(new URLSearchParams(location.search).get('s')) || 20;
const c = document.getElementById('c'), label = document.getElementById('t');
const gl = c.getContext('webgl', { powerPreference: 'high-performance', antialias: false });
if (!gl) { gpuApi.done({ error: 'WebGL is not available on this PC.' }); }
else {
  const vs = 'attribute vec2 a; void main(){ gl_Position = vec4(a,0.,1.); }';
  const fs = `precision highp float; uniform float t; uniform vec2 r;
    void main(){ vec2 p = (gl_FragCoord.xy / r) * 4.0; float v = 0.0;
      for (int i = 0; i < 160; i++) { float fi = float(i);
        p += vec2(sin(p.y*1.3 + t + fi*0.07), cos(p.x*1.7 - t*0.8 + fi*0.05)) * 0.12;
        v += sin(p.x*p.y + fi) * 0.5 + 0.5; }
      gl_FragColor = vec4(fract(v/40.0), fract(v/70.0), fract(v/90.0), 1.0); }`;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog); gl.useProgram(prog);
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'a'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const uT = gl.getUniformLocation(prog, 't'), uR = gl.getUniformLocation(prog, 'r');
  const resize = () => { c.width = Math.floor(innerWidth * devicePixelRatio); c.height = Math.floor(innerHeight * devicePixelRatio); gl.viewport(0, 0, c.width, c.height); };
  resize(); addEventListener('resize', resize);
  let frames = 0, last = performance.now(); const start = last; const fps = [];
  function frame(now) {
    gl.uniform1f(uT, (now - start) / 1000); gl.uniform2f(uR, c.width, c.height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.finish(); frames++;
    if (now - last >= 1000) {
      const f = Math.round(frames * 1000 / (now - last)); frames = 0; last = now; fps.push(f);
      label.textContent = f + ' FPS'; gpuApi.tick({ fps: f });
    }
    if (now - start >= secs * 1000) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      gpuApi.done({ fps, renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown' });
    } else requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
