import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { hashDni } from "./dni-hash.js";

@Injectable()
export class DniHasherService {
  constructor(private readonly config: ConfigService) {}

  hash(dni: string) {
    return hashDni(dni, this.config.getOrThrow<string>("DNI_HASH_PEPPER"));
  }
}
