#!/bin/sh
# 声镜 · macOS / Linux portable launcher.
set -eu
cd "$(dirname "$0")/app"
umask 077
runtime="$PWD/.engine"
mkdir -p "$runtime"
export UV_CACHE_DIR="$runtime/cache"
export UV_PYTHON_INSTALL_DIR="$runtime/python"
export UV_PYTHON_BIN_DIR="$runtime/tools"
export UV_NO_CONFIG=1
export UV_NO_MODIFY_PATH=1
export UV_NO_PROGRESS=1
export PYTHONNOUSERSITE=1
export PYTHONUTF8=1
export PYTHONDONTWRITEBYTECODE=1
for option in "$@"; do
   if [ "$option" = "--offline" ]; then
      export UV_OFFLINE=1
      if [ ! -x "$runtime/uv" ]; then
         printf '%s\n' '本机尚未准备 uv，请先联网运行 sh start.command。'
         exit 1
      fi
   fi
done
sys="$(uname -s)"
arch="$(uname -m)"
case "$sys-$arch" in
   Darwin-arm64) url='https://files.pythonhosted.org/packages/4f/b6/53273f03693939d28b735d44d37dadd578187efefab8f91e1b3fdfb5dbfe/uv-0.14.0-py3-none-macosx_11_0_arm64.whl'
       digest='facb765f1064d5831935155ff350e181a691aeb57671edac3df03e4fc19c43ee' ;;
   Darwin-x86_64) url='https://files.pythonhosted.org/packages/cc/44/25800c67dc2bfc113b878c51d46efb9de2db785315106197530caa393fdf/uv-0.14.0-py3-none-macosx_10_12_x86_64.whl'
       digest='278b26679b8213678e50c675d44fe374086ae4451c10503021fba1745af1317f' ;;
   Linux-aarch64) url='https://files.pythonhosted.org/packages/c3/9c/539451da25a0501c0512317f41678d73a97601e29693ea0737a4b3967c24/uv-0.14.0-py3-none-manylinux2014_aarch64.manylinux_2_17_aarch64.musllinux_1_1_aarch64.whl'
       digest='8e0f49f43a6b8dffa1101e53543e751f8ef2b89e2554b820dfd556bc4a4ae3c3' ;;
   Linux-x86_64) url='https://files.pythonhosted.org/packages/82/2e/71128f4d8235d7d82560f0c9ab305f26880a2122e4402f464dff7aae14f1/uv-0.14.0-py3-none-manylinux2014_x86_64.manylinux_2_17_x86_64.whl'
       digest='db600d1278ae358b79cad74f956e1e147a9d234303dbf67c2749bb9f0446bb66' ;;
   *) printf '%s\n' '当前系统不在适配范围内。支持 macOS 13+ 或近期 Linux 的 x86_64 和 ARM64 版本。'; exit 1 ;;
esac
if [ ! -x "$runtime/uv" ]; then
   printf '%s\n' '首次启动，正在准备本地运行组件。无需管理员权限。'
   filename="$runtime/start-$$.whl"
   if command -v curl >/dev/null 2>&1; then
     curl --proto '=https' --fail --location --silent --show-error --connect-timeout 30 --retry 2 "$url" -o "$filename"
   elif command -v wget >/dev/null 2>&1; then
     wget -q --https-only "$url" -O "$filename"
   else
     printf '%s\n' '下载组件需要 curl 或 wget。'; exit 1
   fi
   if command -v shasum >/dev/null 2>&1; then
     actual="$(shasum -a 256 "$filename" | awk '{print $1}')"
   elif command -v sha256sum >/dev/null 2>&1; then
     actual="$(sha256sum "$filename" | awk '{print $1}')"
   else
     printf '%s\n' '无法校验安装文件，请安装 shasum 或 sha256sum。'; exit 1
   fi
   if [ "$actual" != "$digest" ]; then
     printf '%s\n' '组件校验未通过，已停止。请检查网络，重新解压后再试。'; exit 1
   fi
   if command -v unzip >/dev/null 2>&1; then
     unzip -p "$filename" 'uv-0.14.0.data/scripts/uv' > "$runtime/.new-uv-$$"
   elif command -v python3 >/dev/null 2>&1; then
     python3 -c 'import zipfile,sys;sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read("uv-0.14.0.data/scripts/uv"))' "$filename" > "$runtime/.new-uv-$$"
   else
     printf '%s\n' '请安装 unzip 后重试。'; exit 1
   fi
   chmod u+x "$runtime/.new-uv-$$"
   mv "$runtime/.new-uv-$$" "$runtime/uv"
   rm -f "$filename"
fi
py="$runtime/env/bin/python"
if [ ! -f "$runtime/.ready-1.1.0" ] || [ ! -x "$py" ]; then
   printf '%s\n' '正在准备 Python 3.12、FFmpeg 和本地识别组件，首次启动需要联网。'
   if [ ! -x "$py" ]; then
      "$runtime/uv" venv --managed-python --python 3.12 "$runtime/env"
   fi
   "$runtime/uv" pip install --python "$py" --only-binary :all: -r requirements.txt
   "$py" -B -c 'import imageio_ffmpeg,subprocess; subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),"-version"],stdout=subprocess.DEVNULL,check=True)'
   "$py" -B -c 'import sherpa_onnx'
   "$py" -B -c 'import numpy,onnxruntime'
   touch "$runtime/.ready-1.1.0"
fi
export SHENGJING_FFMPEG="$("$py" -B -c 'import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())')"
exec "$py" -B -X utf8 -u ../scripts/prepare.py --launch "$@"
