// This file was auto-generated. Do not edit.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      capsules: {
        Row: {
          archived_at: string | null
          created_at: string
          creation_body_hash: string | null
          creation_key_hash: string | null
          creation_slot: number
          id: string
          opened_at: string | null
          organizer_id: string
          prompt: string
          snapshot_version: number | null
          status: string
          title: string
          updated_at: string
          version: number
        }
        Insert: {
          archived_at?: string | null
          created_at?: string
          creation_body_hash?: string | null
          creation_key_hash?: string | null
          creation_slot: number
          id?: string
          opened_at?: string | null
          organizer_id: string
          prompt: string
          snapshot_version?: number | null
          status?: string
          title: string
          updated_at?: string
          version?: number
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          creation_body_hash?: string | null
          creation_key_hash?: string | null
          creation_slot?: number
          id?: string
          opened_at?: string | null
          organizer_id?: string
          prompt?: string
          snapshot_version?: number | null
          status?: string
          title?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "capsules_organizer_membership_fk"
            columns: ["id", "organizer_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["capsule_id", "user_id"]
          },
        ]
      }
      contribution_versions: {
        Row: {
          contribution_id: string
          created_at: string
          share_on_open: boolean
          text: string
          upload_id: string | null
          version: number
        }
        Insert: {
          contribution_id: string
          created_at?: string
          share_on_open: boolean
          text: string
          upload_id?: string | null
          version: number
        }
        Update: {
          contribution_id?: string
          created_at?: string
          share_on_open?: boolean
          text?: string
          upload_id?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "contribution_versions_contribution_id_fkey"
            columns: ["contribution_id"]
            isOneToOne: false
            referencedRelation: "contributions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contribution_versions_upload_id_fkey"
            columns: ["upload_id"]
            isOneToOne: false
            referencedRelation: "media_uploads"
            referencedColumns: ["id"]
          },
        ]
      }
      contributions: {
        Row: {
          capsule_id: string
          created_at: string
          current_version: number
          id: string
          kind: string
          owner_id: string
          slot: number
          status: string
          updated_at: string
          withdrawn_at: string | null
        }
        Insert: {
          capsule_id: string
          created_at?: string
          current_version?: number
          id?: string
          kind: string
          owner_id: string
          slot: number
          status?: string
          updated_at?: string
          withdrawn_at?: string | null
        }
        Update: {
          capsule_id?: string
          created_at?: string
          current_version?: number
          id?: string
          kind?: string
          owner_id?: string
          slot?: number
          status?: string
          updated_at?: string
          withdrawn_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contributions_capsule_id_owner_id_fkey"
            columns: ["capsule_id", "owner_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["capsule_id", "user_id"]
          },
          {
            foreignKeyName: "contributions_current_fk"
            columns: ["id", "current_version"]
            isOneToOne: false
            referencedRelation: "contribution_versions"
            referencedColumns: ["contribution_id", "version"]
          },
        ]
      }
      invitations: {
        Row: {
          capsule_id: string
          created_at: string
          expires_at: string
          id: string
          revoked_at: string | null
          token_hash: string
          used_at: string | null
        }
        Insert: {
          capsule_id: string
          created_at?: string
          expires_at: string
          id?: string
          revoked_at?: string | null
          token_hash: string
          used_at?: string | null
        }
        Update: {
          capsule_id?: string
          created_at?: string
          expires_at?: string
          id?: string
          revoked_at?: string | null
          token_hash?: string
          used_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invitations_capsule_id_fkey"
            columns: ["capsule_id"]
            isOneToOne: false
            referencedRelation: "capsules"
            referencedColumns: ["id"]
          },
        ]
      }
      media_uploads: {
        Row: {
          capsule_id: string
          created_at: string
          declared_bytes: number
          declared_mime: string
          duration_seconds: number | null
          expires_at: string
          id: string
          kind: string
          object_id: string
          owner_id: string
          status: string
          validated_at: string | null
          validated_bytes: number | null
          validated_mime: string | null
        }
        Insert: {
          capsule_id: string
          created_at?: string
          declared_bytes: number
          declared_mime: string
          duration_seconds?: number | null
          expires_at: string
          id?: string
          kind: string
          object_id?: string
          owner_id: string
          status?: string
          validated_at?: string | null
          validated_bytes?: number | null
          validated_mime?: string | null
        }
        Update: {
          capsule_id?: string
          created_at?: string
          declared_bytes?: number
          declared_mime?: string
          duration_seconds?: number | null
          expires_at?: string
          id?: string
          kind?: string
          object_id?: string
          owner_id?: string
          status?: string
          validated_at?: string | null
          validated_bytes?: number | null
          validated_mime?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "media_uploads_capsule_id_owner_id_fkey"
            columns: ["capsule_id", "owner_id"]
            isOneToOne: false
            referencedRelation: "memberships"
            referencedColumns: ["capsule_id", "user_id"]
          },
        ]
      }
      memberships: {
        Row: {
          capsule_id: string
          display_name: string
          has_submitted: boolean
          joined_at: string
          revoked_at: string | null
          role: string
          user_id: string
        }
        Insert: {
          capsule_id: string
          display_name: string
          has_submitted?: boolean
          joined_at?: string
          revoked_at?: string | null
          role: string
          user_id: string
        }
        Update: {
          capsule_id?: string
          display_name?: string
          has_submitted?: boolean
          joined_at?: string
          revoked_at?: string | null
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "memberships_capsule_id_fkey"
            columns: ["capsule_id"]
            isOneToOne: false
            referencedRelation: "capsules"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      capsule_progress: {
        Args: { p_capsule_id: string; p_user_id: string }
        Returns: {
          caller_role: string
          id: string
          member_count: number
          prompt: string
          status: string
          submitted_count: number
          title: string
          version: number
        }[]
      }
      create_capsule_once: {
        Args: {
          p_display_name: string
          p_key: string
          p_organizer_id: string
          p_prompt: string
          p_title: string
        }
        Returns: string
      }
      create_capsule_with_organizer: {
        Args: {
          p_display_name: string
          p_organizer_id: string
          p_prompt: string
          p_title: string
        }
        Returns: string
      }
      create_contribution: {
        Args: {
          p_capsule_id: string
          p_kind: string
          p_owner_id: string
          p_share_on_open: boolean
          p_text: string
          p_upload_id?: string
        }
        Returns: {
          id: string
          version: number
        }[]
      }
      edit_contribution: {
        Args: {
          p_capsule_id: string
          p_expected_version: number
          p_id: string
          p_owner_id: string
          p_share_on_open: boolean
          p_text: string
        }
        Returns: {
          id: string
          version: number
        }[]
      }
      list_my_capsules: { Args: never; Returns: Json }
      withdraw_contribution: {
        Args: { p_capsule_id: string; p_id: string; p_owner_id: string }
        Returns: undefined
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalAmplify">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
