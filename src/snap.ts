import crypto from "node:crypto";
import fs from "node:fs/promises";
import { default as ffmpeg } from "fluent-ffmpeg";
import { getSnapAppRenderWithCache } from "twitter-snap";

type TwitterSnapConfig = {
  cookiesFile: string;
  ffmpegAdditonalOption?: string[];
};

const one = <T>(arr: T[]): arr is [T] => arr.length === 1;

export const getRand = () => {
  const S = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const N = 16;
  return Array.from(crypto.randomFillSync(new Uint8Array(N)))
    .map((n) => S[n % S.length])
    .join("");
};

type createTwitterSnapClientParams = TwitterSnapConfig & {
  outputDir?: string;
};

export type EncoderCheckTarget = {
  codec: string;
  format: string;
};

export type EncoderCheckResult = EncoderCheckTarget & {
  available: boolean;
};

export type SnapOptions = {
  theme?: string;
  translate?: string;
  thread?: boolean;
};

export const createTwitterSnapClient = async (config: createTwitterSnapClientParams) => {
  const outputDir = config.outputDir ?? ".temp";
  const api = getSnapAppRenderWithCache({});

  const url = async (url: string, options: SnapOptions = {}) => {
    const rand = getRand();
    const theme = options.theme ?? "RenderOceanBlueDarkColor";
    const data = await api({
      url: url,
      limit: 1,
      cookiesFile: config.cookiesFile,
      sessionType: "file",
      translate: options.translate,
      thread: options.thread,
      callback: async (run) => {
        const output = await run({
          ffmpegTimeout: 30000,
          output: `${outputDir}/${rand}/{id}.{if-photo:png:mp4}`,
          theme,
          translate: options.translate,
          scale: 2,
          width: theme.startsWith("RenderXReference") ? 1200 : 1440, // x.com's column is 600px
          ffmpegAdditonalOption: config.ffmpegAdditonalOption,
        });
        await output.file.tempCleanup();
        return await fs.readdir(`${outputDir}/${rand}`);
      },
    });
    if (one(data)) {
      if (one(data[0])) {
        const dir = `${outputDir}/${rand}`;
        return [dir, `${dir}/${data[0][0]}`] as [string, string];
      }
    }
    throw new Error("Failed to get snapshot");
  };

  const twitter = async (id: string, options?: SnapOptions) => {
    return await url(`https://x.com/elonmusk/status/${id}`, options);
  };
  const pixiv = async (id: string, options?: SnapOptions) => {
    return await url(`https://www.pixiv.net/artworks/${id}`, options);
  };
  return { url, twitter, pixiv };
};

const codes = {
  software: [
    ["libx264", "mp4"] as const,
    ["libx265", "mp4"] as const,
    ["libvpx-vp9", "webm"] as const,
    ["libaom-av1", "webm"] as const,
  ],
  nvenc: [
    ["h264_nvenc", "mp4"] as const,
    ["hevc_nvenc", "mp4"] as const,
    ["av1_nvenc", "webm"] as const,
  ],
  qsv: [
    ["h264_qsv", "mp4"] as const,
    ["hevc_qsv", "mp4"] as const,
    ["av1_qsv", "webm"] as const,
    ["vp9_qsv", "webm"] as const,
  ],
  vaapi: [
    ["h264_vaapi", "mp4"] as const,
    ["hevc_vaapi", "mp4"] as const,
    ["av1_vaapi", "webm"] as const,
    ["vp8_vaapi", "webm"] as const,
    ["vp9_vaapi", "webm"] as const,
  ],
  vulkan: [
    ["h264_vulkan", "mp4"] as const,
    ["hevc_vulkan", "mp4"] as const,
    ["av1_vulkan", "webm"] as const,
  ],
};

const encoderCheck = (codec: string, format: string): Promise<void> => {
  const command = ffmpeg({
    timeout: 0,
  });
  bypassFFmpeg(command);
  command.input("testsrc=duration=1:size=640x360:rate=5");
  command.inputFormat("lavfi");
  command.outputOptions(["-frames:v", "1"]);
  command.outputOptions(["-vf", "format=nv12"]);
  command.outputOptions(["-c:v", codec]);
  command.outputFormat(format);
  command.output("/dev/null");

  const dump = command
    ._getArguments()
    .map((e) => `"${e}"`)
    .join(" ");
  console.debug(`ffmpeg ${dump}`);

  return new Promise((resolve, reject) => {
    command.on("end", () => resolve());
    command.on("error", () => reject());
    command.run();
  });
};

const arrayFromAsync = async <T>(iter: Promise<T>[]): Promise<T[]> => {
  const result: T[] = [];
  for await (const item of iter) {
    result.push(item);
  }
  return result;
};

const bypassFFmpeg = (command: ffmpeg.FfmpegCommand) => {
  const bk = command.availableFormats;
  command.availableFormats = (cb: (err: Error, data: ffmpeg.Formats) => void) => {
    bk.bind(command)((err, data) => {
      const lavfi = {
        canDemux: true,
        canMux: true,
        description: "Lavfi",
      };
      cb(err, { ...data, lavfi });
    });
  };
};

export const checkEncoders = async (
  targets: readonly EncoderCheckTarget[],
): Promise<EncoderCheckResult[]> => {
  return await arrayFromAsync(
    targets.map(async ({ codec, format }) => {
      try {
        await encoderCheck(codec, format);
        return { codec, format, available: true };
      } catch {
        return { codec, format, available: false };
      }
    }),
  );
};

export const checkEncoder = async () => {
  return Object.fromEntries(
    await arrayFromAsync(
      Object.entries(codes).map(async ([name, data]) => {
        const body = await checkEncoders(data.map(([codec, format]) => ({ codec, format })));
        return [name, body];
      }),
    ),
  );
};
