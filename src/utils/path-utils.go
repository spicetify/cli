package utils

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
)

func MigrateConfigFolder() {
	if runtime.GOOS == "windows" {
		source := filepath.Join(os.Getenv("USERPROFILE"), ".spicetify")
		if _, err := os.Stat(source); err == nil {
			destination := GetSpicetifyFolder()
			if same, below := compareFolders(source, destination); same || below {
				return
			}
			spinner, _ := Spinner.Start("Migrating config folder")
			err := Copy(source, destination, true, nil)
			if err != nil {
				spinner.Fail("Failed to migrate config folder")
				Fatal(err)
			}
			os.RemoveAll(source)
			spinner.Success("Migrated config folder")
		}
	}
}

func MigrateFolders() {
	backupPath := filepath.Join(GetSpicetifyFolder(), "Backup")
	extractedPath := filepath.Join(GetSpicetifyFolder(), "Extracted")

	if _, err := os.Stat(backupPath); err == nil {
		newBackupPath := GetStateFolder("Backup")

		if needsMigration(backupPath, newBackupPath) {
			spinner, _ := Spinner.Start("Migrating backup folder")
			err := Copy(backupPath, newBackupPath, true, nil)
			if err != nil {
				spinner.Fail("Failed to migrate backup folder")
				Fatal(err)
			}
			os.RemoveAll(backupPath)
			spinner.Success("Migrated backup folder")
		}
	}

	if _, err := os.Stat(extractedPath); err == nil {
		newExtractedPath := GetStateFolder("Extracted")

		if needsMigration(extractedPath, newExtractedPath) {
			spinner, _ := Spinner.Start("Migrating extracted folder")
			err := Copy(extractedPath, newExtractedPath, true, nil)
			if err != nil {
				spinner.Fail("Failed to migrate extracted folder")
				Fatal(err)
			}
			os.RemoveAll(extractedPath)
			spinner.Success("Migrated extracted folder")
		}
	}
}

// compareFolders reports whether dest is source, or a folder below it. A move
// from source to dest would delete the files in both cases. It looks for dest
// in the tree on disk, so links and other letter case do not matter.
func compareFolders(source, dest string) (same, below bool) {
	destInfo, err := os.Stat(dest)
	if err != nil {
		Fatal(err)
	}
	// The separator at the end makes WalkDir go into a source that is a link.
	root := source + string(filepath.Separator)
	var walkErr error
	_ = filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
		if err == nil && !entry.IsDir() {
			return nil
		}
		var info fs.FileInfo
		if err == nil {
			info, err = os.Stat(path)
		}
		if err != nil {
			// dest can still be in a different folder.
			walkErr = err
			return filepath.SkipDir
		}
		if os.SameFile(info, destInfo) {
			same = path == root
			below = !same
			return filepath.SkipAll
		}
		return nil
	})
	if walkErr != nil && !same && !below {
		Fatal(walkErr)
	}
	return same, below
}

// needsMigration reports whether source must be moved to dest. It stops when
// dest is below source, because the files are not where the caller needs them.
func needsMigration(source, dest string) bool {
	same, below := compareFolders(source, dest)
	if below {
		Fatal(fmt.Errorf("cannot move %s into %s, which is inside it", source, dest))
	}
	return !same
}

func ReplaceEnvVarsInString(input string) string {
	type envVar struct{ name, value string }
	var vars []envVar
	for _, entry := range os.Environ() {
		name, value, ok := strings.Cut(entry, "=")
		// Windows also lists hidden per-drive entries like "=C:=C:\path"
		if !ok || name == "" {
			continue
		}
		vars = append(vars, envVar{name, value})
	}
	slices.SortFunc(vars, func(a, b envVar) int { return len(b.name) - len(a.name) })
	replacements := make([]string, 0, len(vars)*2)
	for _, v := range vars {
		replacements = append(replacements, "$"+v.name, v.value)
	}
	return strings.NewReplacer(replacements...).Replace(input)
}

func GetSpicetifyFolder() string {
	result, isAvailable := os.LookupEnv("SPICETIFY_CONFIG")
	defer func() { CheckExistAndCreate(result) }()

	if isAvailable && len(result) > 0 {
		return result
	}

	if runtime.GOOS == "windows" {
		parent := os.Getenv("APPDATA")

		result = filepath.Join(parent, "spicetify")
	} else if runtime.GOOS == "linux" {
		parent, isAvailable := os.LookupEnv("XDG_CONFIG_HOME")

		if !isAvailable || len(parent) == 0 {
			parent = filepath.Join(os.Getenv("HOME"), ".config")
			CheckExistAndCreate(parent)
		}

		result = filepath.Join(parent, "spicetify")
	} else if runtime.GOOS == "darwin" {
		parent := filepath.Join(os.Getenv("HOME"), ".config")
		CheckExistAndCreate(parent)

		result = filepath.Join(parent, "spicetify")
	}

	return result
}

func GetStateFolder(name string) string {
	result, isAvailable := os.LookupEnv("SPICETIFY_STATE")
	defer func() { CheckExistAndCreate(result) }()

	if isAvailable && len(result) > 0 {
		return result
	}

	if runtime.GOOS == "windows" {
		parent := os.Getenv("APPDATA")

		result = filepath.Join(parent, "spicetify")
	} else if runtime.GOOS == "linux" {
		parent, isAvailable := os.LookupEnv("XDG_STATE_HOME")

		if !isAvailable || len(parent) == 0 {
			parent = filepath.Join(os.Getenv("HOME"), ".local", "state")
			CheckExistAndCreate(parent)
		}

		result = filepath.Join(parent, "spicetify")
	} else if runtime.GOOS == "darwin" {
		parent := filepath.Join(os.Getenv("HOME"), ".local", "state")
		CheckExistAndCreate(parent)

		result = filepath.Join(parent, "spicetify")
	}

	return GetSubFolder(result, name)
}

// GetSubFolder checks if folder `name` is available in specified folder,
// else creates then returns the path.
func GetSubFolder(folder string, name string) string {
	dir := filepath.Join(folder, name)
	CheckExistAndCreate(dir)

	return dir
}

var userAppsFolder = GetSubFolder(GetSpicetifyFolder(), "CustomApps")
var userExtensionsFolder = GetSubFolder(GetSpicetifyFolder(), "Extensions")

func GetCustomAppSubfolderPath(folderPath string) string {
	entries, err := os.ReadDir(folderPath)
	if err != nil {
		return ""
	}

	for _, entry := range entries {
		if entry.IsDir() {
			subfolderPath := filepath.Join(folderPath, entry.Name())
			indexPath := filepath.Join(subfolderPath, "index.js")

			if _, err := os.Stat(indexPath); err == nil {
				return subfolderPath
			}

			if subfolderPath := GetCustomAppSubfolderPath(subfolderPath); subfolderPath != "" {
				return subfolderPath
			}
		}
	}

	return ""
}

func GetCustomAppPath(name string) (string, error) {
	customAppFolderPath := filepath.Join(userAppsFolder, name)

	if _, err := os.Stat(customAppFolderPath); err == nil {
		customAppActualFolderPath := GetCustomAppSubfolderPath(customAppFolderPath)
		if customAppActualFolderPath != "" {
			return customAppActualFolderPath, nil
		}
		return customAppFolderPath, nil
	}

	customAppFolderPath = filepath.Join(GetExecutableDir(), "CustomApps", name)

	if _, err := os.Stat(customAppFolderPath); err == nil {
		customAppActualFolderPath := GetCustomAppSubfolderPath(customAppFolderPath)
		if customAppActualFolderPath != "" {
			return customAppActualFolderPath, nil
		}
		return customAppFolderPath, nil
	}

	return "", errors.New("custom app not found")
}

func GetExtensionPath(name string) (string, error) {
	extFilePath := filepath.Join(userExtensionsFolder, name)

	if _, err := os.Stat(extFilePath); err == nil {
		return extFilePath, nil
	}

	extFilePath = filepath.Join(GetExecutableDir(), "Extensions", name)

	if _, err := os.Stat(extFilePath); err == nil {
		return extFilePath, nil
	}

	return "", errors.New("extension not found")
}
