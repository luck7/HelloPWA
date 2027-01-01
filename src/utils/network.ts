export type ConnectionStatus = "online" | "offline";

export function getConnectionStatus(isOnline: boolean): ConnectionStatus {
  return isOnline ? "online" : "offline";
}

export function getConnectionStatusLabel(status: ConnectionStatus): string {
  return status === "online" ? "在线" : "离线";
}
