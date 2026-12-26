import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { AuthGuard, cookieValue } from "./auth.guard.js";
import { CsrfGuard } from "./csrf.guard.js";
import { ProfileService, type ProfileActor } from "./profile.service.js";

type ProfileRequest = FastifyRequest & { user: ProfileActor };
const profileUpdateSchema = z.object({
  full_name: z.string().trim().min(1).max(160).optional(),
  phone: z.string().trim().max(40).nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0);

@Controller("auth/profile")
@UseGuards(AuthGuard)
export class ProfileController {
  constructor(@Inject(ProfileService) private readonly profile: ProfileService) {}

  @Get()
  async get(@Req() request: ProfileRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    reply.header("Cache-Control","private, no-store");
    return this.profile.getProfile(request.user);
  }

  @Patch()
  @UseGuards(CsrfGuard)
  update(@Req() request: ProfileRequest, @Body() body: unknown) {
    const parsed = profileUpdateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException("Enter a valid name or contact number.");
    return this.profile.updateProfile(request.user,parsed.data,request.ip);
  }

  @Post("avatar")
  @UseGuards(CsrfGuard)
  uploadAvatar(
    @Req() request: ProfileRequest,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    if (!Buffer.isBuffer(body)) throw new BadRequestException("Choose a PNG or JPEG profile photo up to 2 MB.");
    const mediaType = request.headers["x-file-media-type"];
    if (typeof mediaType !== "string") throw new BadRequestException("Choose a PNG or JPEG profile photo.");
    reply.header("Cache-Control","private, no-store");
    return this.profile.uploadAvatar(request.user,body,mediaType,request.ip);
  }

  @Get("avatar")
  async avatar(@Req() request: ProfileRequest, @Res() reply: FastifyReply) {
    const result = await this.profile.avatar(request.user);
    return reply.type(result.mediaType).header("Cache-Control","private, no-store")
      .header("X-Content-Type-Options","nosniff").send(result.bytes);
  }

  @Get("sessions")
  sessions(@Req() request: ProfileRequest) {
    return this.profile.sessions(request.user,cookieValue(request.headers.cookie,"ph_refresh"));
  }

  @Post("sessions/revoke-others")
  @UseGuards(CsrfGuard)
  revokeOthers(@Req() request: ProfileRequest) {
    return this.profile.revokeOtherSessions(
      request.user,cookieValue(request.headers.cookie,"ph_refresh"),request.ip,
    );
  }

  @Delete("sessions/:id")
  @UseGuards(CsrfGuard)
  revokeSession(@Req() request: ProfileRequest, @Param("id") id: string) {
    return this.profile.revokeSession(
      request.user,id,cookieValue(request.headers.cookie,"ph_refresh"),request.ip,
    );
  }

  @Get("activity")
  activity(
    @Req() request: ProfileRequest,
    @Query("from") from?: string,
    @Query("to") to?: string,
    @Query("limit") limit?: string,
    @Query("offset") offset?: string,
  ) {
    return this.profile.activity(request.user,{ from,to,limit,offset });
  }

  @Get("signins")
  signins(@Req() request: ProfileRequest, @Query("limit") limit?: string) {
    const pageSize = limit === undefined ? 20 : Number.parseInt(limit,10);
    if (!Number.isInteger(pageSize)) throw new BadRequestException("Choose a valid sign-in history page size.");
    return this.profile.signins(request.user,pageSize);
  }
}
